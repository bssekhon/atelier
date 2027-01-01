using System.Net.WebSockets;
using System.Security.Claims;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading.Channels;
using System.Threading.RateLimiting;
using Atelier.Core;
using Atelier.Server;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;

var builder = WebApplication.CreateBuilder(args);
var config = builder.Configuration;

// ---- storage: a folder (development) or SQL Server
var provider = config["Atelier:Store:Provider"] ?? "File";
if (string.Equals(provider, "SqlServer", StringComparison.OrdinalIgnoreCase))
{
#if ATELIER_OFFLINE
    throw new InvalidOperationException("This build has no SQL Server store (built with AtelierOffline=true).");
#else
    var cs = config.GetConnectionString("Atelier") is { Length: > 0 } c ? c : throw new InvalidOperationException("Set ConnectionStrings:Atelier.");
    builder.Services.AddDbContextFactory<Atelier.Data.SqlServer.AtelierDbContext>(o =>
        Microsoft.EntityFrameworkCore.SqlServerDbContextOptionsExtensions.UseSqlServer(o, cs));
    builder.Services.AddSingleton<IAtelierStore, Atelier.Data.SqlServer.SqlServerStore>();
#endif
}
else
{
    var folder = Path.GetFullPath(config["Atelier:Store:Folder"] ?? "../../data", builder.Environment.ContentRootPath);
    builder.Services.AddSingleton<IAtelierStore>(new FileStore(folder));
}
builder.Services.AddSingleton<RoomManager>();
builder.Services.AddSingleton<FileService>();
builder.Services.AddSingleton<ProjectService>();
builder.Services.AddSingleton<CommentService>();
builder.Services.AddSingleton<LibraryLinkService>();
builder.Services.AddSingleton<AccessTokenService>();
builder.Services.AddSingleton<LibraryService>();
builder.Services.AddSingleton<AtelierMcpServer>();
builder.Services.AddSingleton<ApprovalStore>();
builder.Services.AddSingleton<ReviewService>();
builder.Services.AddSingleton<HistoryService>();
builder.Services.AddSingleton<NotificationService>();
builder.Services.AddHttpClient("figma", c => c.Timeout = TimeSpan.FromSeconds(120));
builder.Services.AddSingleton<IFigmaApiFactory, FigmaApiFactory>();
builder.Services.AddSingleton<FigmaImportService>();
// Website imports: a headless browser per import; pictures and fonts fetched without following redirects on their own
// (each hop is checked by AddressGuard).
builder.Services.AddHttpClient("website", c => { c.Timeout = TimeSpan.FromSeconds(30); c.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (compatible; Atelier website import)"); })
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
builder.Services.AddSingleton<IWebsiteBrowserFactory, ChromeBrowserFactory>();
builder.Services.AddSingleton<WebsiteImportService>();
// The design assistant (Atelier:Ai): the Anthropic Messages API over plain HTTP.
builder.Services.AddHttpClient("anthropic", c => c.Timeout = TimeSpan.FromMinutes(4));
builder.Services.AddSingleton<DesignAssistant>();
builder.Services.AddHttpContextAccessor();
builder.Services.AddHttpClient(nameof(BackgroundOutbox), c => c.Timeout = TimeSpan.FromSeconds(20));
builder.Services.AddSingleton<BackgroundOutbox>();
builder.Services.AddSingleton<INotificationOutbox>(sp => sp.GetRequiredService<BackgroundOutbox>());
builder.Services.AddHostedService(sp => sp.GetRequiredService<BackgroundOutbox>());

var keys = config["Atelier:DataProtection:KeysFolder"];
var dp = builder.Services.AddDataProtection().SetApplicationName("Atelier");
if (!string.IsNullOrWhiteSpace(keys)) dp.PersistKeysToFileSystem(new DirectoryInfo(keys));

builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(o =>
{
    o.Cookie.Name = "atelier";
    o.Cookie.HttpOnly = true;
    o.Cookie.SameSite = SameSiteMode.Strict;
    o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
    o.ExpireTimeSpan = TimeSpan.FromDays(7);
    o.SlidingExpiration = true;
    o.Events.OnRedirectToLogin = ctx => { ctx.Response.StatusCode = 401; return Task.CompletedTask; };
    o.Events.OnRedirectToAccessDenied = ctx => { ctx.Response.StatusCode = 403; return Task.CompletedTask; };
    // A disabled or deleted account is signed out at its next request.
    o.Events.OnValidatePrincipal = async ctx =>
    {
        var store = ctx.HttpContext.RequestServices.GetRequiredService<IAtelierStore>();
        if (!Guid.TryParse(ctx.Principal?.FindFirstValue(ClaimTypes.NameIdentifier), out var id) || await store.GetUserAsync(id) is not { Enabled: true } u
            || u.Role != ctx.Principal!.FindFirstValue(ClaimTypes.Role))
        {
            ctx.RejectPrincipal();
            await ctx.HttpContext.SignOutAsync();
        }
    };
});
builder.Services.AddAuthorization();
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddPolicy("mcp", http => RateLimitPartition.GetFixedWindowLimiter(http.Request.Headers.Authorization.ToString() is { Length: > 20 } t ? AccessTokenService.HashOf(t) : http.Connection.RemoteIpAddress?.ToString() ?? "?",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 600, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    o.AddPolicy("ai", http => RateLimitPartition.GetFixedWindowLimiter(http.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? http.Connection.RemoteIpAddress?.ToString() ?? "?",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    o.AddPolicy("login", http => RateLimitPartition.GetFixedWindowLimiter(http.Connection.RemoteIpAddress?.ToString() ?? "?",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
});
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase);

var app = builder.Build();
var store = app.Services.GetRequiredService<IAtelierStore>();
await store.InitializeAsync();
await Seed.EnsureAdminAsync(store, config, app.Logger);
await Seed.MigrateRolesAsync(store, app.Logger);
app.Lifetime.ApplicationStopping.Register(() => app.Services.GetRequiredService<RoomManager>().SaveAllAsync().GetAwaiter().GetResult());

app.Use(async (http, next) =>
{
    var h = http.Response.Headers;
    h.XContentTypeOptions = "nosniff";
    h["Referrer-Policy"] = "same-origin";
    h.ContentSecurityPolicy = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'";
    // State-changing API calls must come from the app itself (a cross-site form can't set this header).
    if (http.Request.Path.StartsWithSegments("/api") && !HttpMethods.IsGet(http.Request.Method) && !HttpMethods.IsHead(http.Request.Method)
        && http.Request.Headers["X-Atelier-Request"] != "1")
    {
        http.Response.StatusCode = 400;
        await http.Response.WriteAsJsonAsync(new { title = "Missing X-Atelier-Request header." });
        return;
    }
    try { await next(); }
    catch (ApiException e)
    {
        http.Response.StatusCode = e.Status;
        await http.Response.WriteAsJsonAsync(new { title = e.Message });
    }
    catch (ReviewService.ReviewException e)
    {
        http.Response.StatusCode = e.Status;
        await http.Response.WriteAsJsonAsync(new { title = e.Message });
    }
    catch (CommentException e)
    {
        http.Response.StatusCode = e.Status;
        await http.Response.WriteAsJsonAsync(new { title = e.Message });
    }
});
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.UseWebSockets(new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(20) });
app.UseDefaultFiles();
app.UseStaticFiles();

var api = app.MapGroup("/api");

// ---- accounts
api.MapPost("/auth/login", async (LoginRequest req, HttpContext http) =>
{
    var u = await store.FindUserAsync(req.UserName?.Trim() ?? "");
    if (u is not { Enabled: true } || !Passwords.Verify(req.Password ?? "", u.PasswordHash)) throw new ApiException(401, "Wrong user name or password.");
    var claims = new[] { new Claim(ClaimTypes.NameIdentifier, u.Id.ToString()), new Claim(ClaimTypes.Name, u.UserName), new Claim(ClaimTypes.Role, u.Role) };
    await http.SignInAsync(new ClaimsPrincipal(new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme)));
    return Results.Ok(UserView.Of(u));
}).RequireRateLimiting("login");
api.MapPost("/auth/logout", async (HttpContext http) => { await http.SignOutAsync(); return Results.NoContent(); });
api.MapGet("/auth/me", async (ClaimsPrincipal p) => Results.Ok(UserView.Of(await Me(p)))).RequireAuthorization();
api.MapPut("/auth/password", async (PasswordRequest req, ClaimsPrincipal p) =>
{
    var u = await Me(p);
    if (!Passwords.Verify(req.Current ?? "", u.PasswordHash)) throw new ApiException(400, "The current password isn't right.");
    try { Passwords.CheckStrength(req.Password ?? ""); } catch (ArgumentException e) { throw new ApiException(400, e.Message); }
    u.PasswordHash = Passwords.Hash(req.Password!);
    await store.SaveUserAsync(u);
    return Results.NoContent();
}).RequireAuthorization();
api.MapPut("/auth/me/notifications", async (MyNotificationsRequest req, ClaimsPrincipal p) =>
{
    var u = await Me(p);
    if (req.Email is { } email) u.Email = CleanEmail(email);
    if (req.EmailNotifications is { } on) u.EmailNotifications = on;
    await store.SaveUserAsync(u);
    return Results.Ok(UserView.Of(u));
}).RequireAuthorization();

// ---- notifications: the bell, and the admin's email and webhook settings
api.MapGet("/notifications", async (ClaimsPrincipal p) =>
{
    var me = await Me(p);
    var list = await store.ListNotificationsAsync(me.Id, 50);
    return Results.Ok(new { unread = list.Count(n => n.ReadUtc is null), items = list });
}).RequireAuthorization();
api.MapPost("/notifications/read", async (ReadRequest req, ClaimsPrincipal p) =>
{
    await store.MarkNotificationsReadAsync((await Me(p)).Id, req.Ids);
    return Results.NoContent();
}).RequireAuthorization();
var notifyAdmin = api.MapGroup("/settings/notifications").RequireAuthorization(p => p.RequireRole(Roles.Admin));
notifyAdmin.MapGet("", async (BackgroundOutbox outbox) =>
{
    var e = outbox.Email;
    return Results.Ok(new
    {
        email = new { e.Configured, e.Host, e.Port, e.From, last = outbox.LastEmail is { } l ? new { l.Utc, l.Error } : null },
        publicUrl = config["Atelier:PublicUrl"] ?? "",
        kinds = NotificationService.Kinds,
        webhooks = (await store.ListWebhooksAsync()).Select(w => new
        {
            w.Id, w.Name, w.Url, w.Kind, w.Events, w.Enabled,
            last = outbox.WebhookStatus.TryGetValue(w.Id, out var st) ? new { st.Utc, st.Error } : null,
        }),
    });
});
notifyAdmin.MapPut("/webhooks", async (List<Webhook> list) =>
{
    if (list.Count > 20) throw new ApiException(400, "At most 20 webhooks.");
    foreach (var w in list)
    {
        w.Name = (w.Name ?? "").Trim();
        if (w.Name.Length is 0 or > 100) throw new ApiException(400, "Give each webhook a name (up to 100 characters).");
        if (!BackgroundOutbox.ValidUrl(w.Url)) throw new ApiException(400, $"{w.Name}: the address must start with https://.");
        if (w.Kind is not ("slack" or "teams" or "json")) throw new ApiException(400, $"{w.Name}: choose Slack, Teams or JSON.");
        w.Events = w.Events.Where(NotificationService.Kinds.Contains).Distinct().ToList();
        if (w.Id == Guid.Empty) w.Id = Guid.NewGuid();
    }
    await store.SaveWebhooksAsync(list);
    return Results.NoContent();
});
notifyAdmin.MapPost("/test", async (TestRequest req, ClaimsPrincipal p, NotificationService notes, BackgroundOutbox outbox) =>
{
    var me = await Me(p);
    if (req.WebhookId is { } w)
    {
        if ((await store.ListWebhooksAsync()).All(x => x.Id != w)) throw new ApiException(404, "There's no such webhook.");
        outbox.EnqueueFor(w, new NotificationEvent(NotificationService.Test, "Test notification from Atelier", "If you can read this, Atelier can post here.", "/", LibraryService.Display(me), ""));
    }
    else await notes.TestAsync(me, me);
    return Results.Accepted();
});

var users = api.MapGroup("/users").RequireAuthorization(p => p.RequireRole(Roles.Admin));
users.MapGet("", async () => Results.Ok((await store.ListUsersAsync()).OrderBy(u => u.UserName).Select(UserView.Of)));
users.MapPost("", async (UserRequest req) =>
{
    var name = (req.UserName ?? "").Trim();
    if (name.Length is < 2 or > 100 || name.Any(char.IsWhiteSpace)) throw new ApiException(400, "A user name is 2–100 characters, no spaces.");
    if (await store.FindUserAsync(name) is not null) throw new ApiException(409, "That user name is taken.");
    try { Passwords.CheckStrength(req.Password ?? ""); } catch (ArgumentException e) { throw new ApiException(400, e.Message); }
    var u = new User
    {
        UserName = name, FullName = (req.FullName ?? name).Trim(), Role = Roles.All.Contains(req.Role) ? req.Role! : Roles.Designer,
        PasswordHash = Passwords.Hash(req.Password!), Color = Seed.ColorFor(name), Sites = await SiteAccessAsync(req.Sites), Email = CleanEmail(req.Email)
    };
    await store.SaveUserAsync(u);
    return Results.Ok(UserView.Of(u));
});
users.MapPut("/{id:guid}", async (Guid id, UserRequest req, ClaimsPrincipal p) =>
{
    var u = await store.GetUserAsync(id) ?? throw new ApiException(404, "There's no such user.");
    var me = await Me(p);
    if (req.FullName is { } fn) u.FullName = fn.Trim();
    if (req.Role is { } role && Roles.All.Contains(role))
    {
        if (u.Id == me.Id && role != Roles.Admin) throw new ApiException(400, "You can't take Admin away from yourself.");
        u.Role = role;
    }
    if (req.Sites is not null) u.Sites = await SiteAccessAsync(req.Sites);
    if (req.Email is not null) u.Email = CleanEmail(req.Email);
    if (req.Enabled is { } on)
    {
        if (u.Id == me.Id && !on) throw new ApiException(400, "You can't disable yourself.");
        u.Enabled = on;
    }
    if (req.Password is { Length: > 0 } pw)
    {
        try { Passwords.CheckStrength(pw); } catch (ArgumentException e) { throw new ApiException(400, e.Message); }
        u.PasswordHash = Passwords.Hash(pw);
    }
    await store.SaveUserAsync(u);
    return Results.Ok(UserView.Of(u));
});
users.MapDelete("/{id:guid}", async (Guid id, ClaimsPrincipal p) =>
{
    if ((await Me(p)).Id == id) throw new ApiException(400, "You can't delete yourself.");
    await store.DeleteUserAsync(id);
    return Results.NoContent();
});

// People to ask for a review (names and roles only).
api.MapGet("/people", async (Guid? fileId, ClaimsPrincipal p) =>
{
    var me = await Me(p);
    // Viewers see people only for a file (to @mention them in comments); the full list is for sharing reviews.
    if (!Roles.CanEdit(me.Role) && fileId is null) throw new ApiException(403, "Viewers can't share reviews.");
    // For a file: only the people who can see it (a private project's members and Admins).
    var file = fileId is { } fid ? await store.GetFileAsync(fid) : null;
    if (file != null && !await FileVisibility.CanSeeAsync(store, me, file.Id)) throw new ApiException(404, "There's no such file.");
    var projectsById = await FileVisibility.ProjectsAsync(store);
    return Results.Ok((await store.ListUsersAsync()).Where(u => u.Enabled && (file is null || FileVisibility.CanSee(u, file, projectsById)))
        .OrderBy(u => u.FullName).Select(u => new { u.Id, name = LibraryService.Display(u), u.Role }));
}).RequireAuthorization();

// ---- sites of a multi-site implementation (everyone can list them; admins manage them)
api.MapGet("/sites", async () => Results.Ok(await store.ListSitesAsync())).RequireAuthorization();
var sites = api.MapGroup("/sites").RequireAuthorization(p => p.RequireRole(Roles.Admin));
sites.MapPost("", async (SiteRequest req) =>
{
    var key = (req.Key ?? "").Trim().ToLowerInvariant();
    if (!Site.ValidKey(key)) throw new ApiException(400, "A site key is 2–40 lower-case letters, digits and dashes, starting with a letter (and not \"shared\").");
    if ((await store.ListSitesAsync()).Any(x => x.Key == key)) throw new ApiException(409, "There's already a site with that key.");
    var site = new Site { Key = key, Name = SiteName(req.Name, key), Description = (req.Description ?? "").Trim() };
    await store.SaveSiteAsync(site);
    return Results.Ok(site);
});
sites.MapPut("/{key}", async (string key, SiteRequest req) =>
{
    var site = (await store.ListSitesAsync()).FirstOrDefault(x => x.Key == key) ?? throw new ApiException(404, "There's no such site.");
    if (req.Name is not null) site.Name = SiteName(req.Name, key);
    if (req.Description is not null) site.Description = req.Description.Trim();
    await store.SaveSiteAsync(site);
    return Results.Ok(site);
});
sites.MapDelete("/{key}", async (string key) => { await store.DeleteSiteAsync(key); return Results.NoContent(); });

// ---- brand fonts: Admins upload them; everyone signed in uses them (served from here, so the CSP needs no change)
api.MapGet("/fonts", async () => Results.Ok(await store.ListFontsAsync())).RequireAuthorization();
api.MapGet("/fonts.css", async (HttpContext http) =>
{
    http.Response.Headers.CacheControl = "private, no-cache";
    return Results.Text(string.Join("\n", (await store.ListFontsAsync()).Select(f => f.FontFace($"/api/fonts/{f.Id}/file"))), "text/css");
}).RequireAuthorization();
api.MapGet("/fonts/{id:guid}/file", async (Guid id, HttpContext http) =>
{
    var f = await store.GetFontAsync(id) ?? throw new ApiException(404, "There's no such font.");
    var (ext, mime) = BrandFont.Formats[f.Format];
    http.Response.Headers.CacheControl = "private, max-age=31536000, immutable";
    http.Response.Headers.ContentSecurityPolicy = "default-src 'none'; sandbox";
    return Results.File(f.Data, mime, http.Request.Query.ContainsKey("download") ? FontFileName(f) : null);
}).RequireAuthorization();
var fontsAdmin = api.MapGroup("/fonts").RequireAuthorization(p => p.RequireRole(Roles.Admin));
fontsAdmin.MapPost("", async (HttpRequest request, ClaimsPrincipal p) =>
{
    var me = await Me(p);
    if (!request.HasFormContentType) throw new ApiException(400, "Send the font as a form upload.");
    var form = await request.ReadFormAsync();
    var upload = form.Files.GetFile("file") ?? throw new ApiException(400, "Choose a font file.");
    if (upload.Length > 10 * 1024 * 1024) throw new ApiException(413, "Font files are at most 10 MB.");
    using var ms = new MemoryStream();
    await upload.CopyToAsync(ms);
    var data = ms.ToArray();
    var format = BrandFont.Sniff(data) ?? throw new ApiException(415, "Use a WOFF2, WOFF, TTF or OTF font file.");
    var family = BrandFont.CleanFamily(form["family"]) ?? throw new ApiException(400, "Give the family a name of letters, digits, spaces and dashes (up to 60).");
    var weight = int.TryParse(form["weight"], out var w) && w is >= 100 and <= 900 && w % 100 == 0 ? w : throw new ApiException(400, "The weight is 100, 200, … 900.");
    var style = form["style"].ToString() == "italic" ? "italic" : "normal";
    // The same family, weight and style again replaces the old file.
    foreach (var old in (await store.ListFontsAsync()).Where(f => string.Equals(f.Family, family, StringComparison.OrdinalIgnoreCase) && f.Weight == weight && f.Style == style))
        await store.DeleteFontAsync(old.Id);
    var font = new BrandFont { Family = family, Weight = weight, Style = style, Format = format, Bytes = data.Length, Data = data, UploadedBy = LibraryService.Display(me) };
    await store.SaveFontAsync(font);
    return Results.Ok(font);
});
fontsAdmin.MapDelete("/{id:guid}", async (Guid id) => { await store.DeleteFontAsync(id); return Results.NoContent(); });

// ---- projects: groups of files, open to everyone or private to their members (Admins see all)
var projects = api.MapGroup("/projects").RequireAuthorization();
projects.MapGet("", async (ClaimsPrincipal p) =>
{
    var me = await Me(p);
    var all = await store.ListProjectsAsync();
    var counts = (await store.ListFilesAsync()).Where(f => f.ProjectId != null).GroupBy(f => f.ProjectId!.Value).ToDictionary(g => g.Key, g => g.Count());
    var people = (await store.ListUsersAsync()).ToDictionary(u => u.Id);
    return Results.Ok(all.Where(x => x.CanSee(me)).Select(x => ProjectView.Of(x, me, counts.GetValueOrDefault(x.Id), people)));
});
projects.MapPost("", async (ProjectRequest req, ClaimsPrincipal p, ProjectService svc) =>
{
    var me = await Me(p);
    var x = await svc.CreateAsync(me, req.Name, req.Description, req.Private ?? false, req.MemberIds);
    return Results.Ok(ProjectView.Of(x, me, 0, (await store.ListUsersAsync()).ToDictionary(u => u.Id)));
});
projects.MapPut("/{id:guid}", async (Guid id, ProjectRequest req, ClaimsPrincipal p, ProjectService svc) =>
{
    var me = await Me(p);
    var x = await svc.UpdateAsync(me, id, req.Name, req.Description, req.Private, req.MemberIds);
    var count = (await store.ListFilesAsync()).Count(f => f.ProjectId == id);
    return Results.Ok(ProjectView.Of(x, me, count, (await store.ListUsersAsync()).ToDictionary(u => u.Id)));
});
projects.MapDelete("/{id:guid}", async (Guid id, ClaimsPrincipal p, ProjectService svc) => { await svc.DeleteAsync(await Me(p), id); return Results.NoContent(); });

// ---- files
var files = api.MapGroup("/files").RequireAuthorization();
// A file in a private project is "no such file" to anyone who can't see the project, on every /files/{id} route.
files.AddEndpointFilter(async (ctx, next) =>
{
    if (ctx.HttpContext.Request.RouteValues.TryGetValue("id", out var raw) && Guid.TryParse(raw?.ToString(), out var fid)
        && !await FileVisibility.CanSeeAsync(store, await Me(ctx.HttpContext.User), fid))
        throw new ApiException(404, "There's no such file.");
    return await next(ctx);
});
files.MapGet("", async (ClaimsPrincipal p) =>
{
    var me = await Me(p);
    var list = (await FileVisibility.VisibleAsync(store, me)).OrderByDescending(f => f.UpdatedUtc).ToList();
    // Viewers see the approved version, pictures included.
    if (!Roles.CanEdit(me.Role)) foreach (var f in list) f.ThumbnailId = f.ApprovedThumbnailId;
    return Results.Ok(list);
});
files.MapPost("", async (FileRequest req, ClaimsPrincipal p, FileService svc, ProjectService projectSvc) =>
{
    var me = await Editor(p);
    return Results.Ok(await svc.CreateAsync(me, req.Name, await projectSvc.TargetAsync(me, req.ProjectId)));
});
files.MapPut("/{id:guid}/project", async (Guid id, MoveRequest req, ClaimsPrincipal p, ProjectService projectSvc) =>
    Results.Ok(await projectSvc.MoveAsync(await Editor(p), id, req.ProjectId)));
files.MapGet("/{id:guid}", async (Guid id) => Results.Ok(await store.GetFileAsync(id) ?? throw new ApiException(404, "There's no such file.")));
files.MapPut("/{id:guid}", async (Guid id, FileRequest req, ClaimsPrincipal p, FileService svc) => Results.Ok(await svc.RenameAsync(await Editor(p), id, req.Name)));
files.MapDelete("/{id:guid}", async (Guid id, ClaimsPrincipal p, FileService svc) =>
{
    var me = await Me(p);
    if (me.Role != Roles.Admin) throw new ApiException(403, "Only admins can delete files.");
    await svc.DeleteAsync(me, id);
    return Results.NoContent();
});
// Figma: a new file from a Figma file, and updating a file from its Figma source (the token is used once, never stored).
files.MapPost("/figma", async (FigmaImportRequest req, ClaimsPrincipal p, FigmaImportService figma, ProjectService projectSvc, CancellationToken ct) =>
{
    var me = await Editor(p);
    return Results.Ok(await figma.ImportAsync(me, req.Link, req.Token, req.Name, ct, req.Variables, await projectSvc.TargetAsync(me, req.ProjectId)));
});
// The design assistant: proposes edits to the draft (the editor applies them).
files.MapPost("/{id:guid}/assistant", async (Guid id, AssistantRequest req, ClaimsPrincipal p, DesignAssistant assistant, CancellationToken ct) =>
    Results.Ok(await assistant.AskAsync(await Editor(p), id, req, ct))).RequireRateLimiting("ai");
api.MapGet("/assistant/status", (DesignAssistant assistant) => Results.Ok(new { enabled = assistant.Enabled })).RequireAuthorization();
// A new file from a live website (its pages at desktop, tablet and mobile widths).
files.MapPost("/website", async (WebsiteImportRequest req, ClaimsPrincipal p, WebsiteImportService website, ProjectService projectSvc, CancellationToken ct) =>
{
    var me = await Editor(p);
    return Results.Ok(await website.ImportAsync(me, req.Url, req.Pages ?? 5, req.Name, req.Fonts == true, await projectSvc.TargetAsync(me, req.ProjectId), ct));
});
api.MapGet("/website/status", (IConfiguration config) =>
{
    var o = WebsiteOptions.From(config);
    return Results.Ok(new { enabled = o.Enabled, browser = ChromeBrowserFactory.FindBrowser(o.BrowserPath) != null, maxPages = o.MaxPages });
}).RequireAuthorization();
files.MapPost("/{id:guid}/figma/update", async (Guid id, FigmaUpdateRequest req, ClaimsPrincipal p, FigmaImportService figma, CancellationToken ct) =>
    Results.Ok(await figma.UpdateAsync(await Editor(p), id, req.Token, ct, req.Variables)));
// The plugin for Figma that exports variables on any plan (figma-plugin/ in the repo), as a zip to import in Figma's desktop app.
api.MapGet("/figma/plugin.zip", () =>
{
    var asm = typeof(FigmaImportService).Assembly;
    var ms = new MemoryStream();
    using (var zip = new System.IO.Compression.ZipArchive(ms, System.IO.Compression.ZipArchiveMode.Create, leaveOpen: true))
        foreach (var name in asm.GetManifestResourceNames().Where(n => n.StartsWith("figma-plugin/")))
        {
            using var src = asm.GetManifestResourceStream(name)!;
            using var dst = zip.CreateEntry("atelier-export-variables/" + name["figma-plugin/".Length..]).Open();
            src.CopyTo(dst);
        }
    return Results.File(ms.ToArray(), "application/zip", "atelier-export-variables.zip");
}).RequireAuthorization();
// ---- canvas comments (everyone who sees the file, Viewers too); the files filter above hides private projects' files
async Task<IResult> CommentsChanged(Guid fileId, RoomManager rooms, object? result)
{
    await rooms.SignalAsync(fileId, "{\"t\":\"comments\"}");
    return result is null ? Results.NoContent() : Results.Ok(result);
}
files.MapGet("/{id:guid}/comments", async (Guid id, ClaimsPrincipal p, CommentService comments) => Results.Ok(await comments.ListAsync(await Me(p), id)));
files.MapPost("/{id:guid}/comments", async (Guid id, CommentRequest req, ClaimsPrincipal p, CommentService comments, RoomManager rooms) =>
    await CommentsChanged(id, rooms, await comments.CreateAsync(await Me(p), id, req.PageId, req.NodeId, req.X ?? 0, req.Y ?? 0, req.Text, req.Mentions, default, req.PageX, req.PageY)));
files.MapPost("/{id:guid}/comments/{thread:guid}/replies", async (Guid id, Guid thread, CommentRequest req, ClaimsPrincipal p, CommentService comments, RoomManager rooms) =>
    await CommentsChanged(id, rooms, await comments.ReplyAsync(await Me(p), id, thread, req.Text, req.Mentions)));
files.MapPut("/{id:guid}/comments/{thread:guid}", async (Guid id, Guid thread, CommentRequest req, ClaimsPrincipal p, CommentService comments, RoomManager rooms) =>
{
    var me = await Me(p);
    var t = req.Resolved is { } r ? await comments.ResolveAsync(me, id, thread, r) : await comments.MoveAsync(me, id, thread, req.PageId, req.NodeId, req.X ?? double.NaN, req.Y ?? double.NaN, default, req.PageX, req.PageY);
    return await CommentsChanged(id, rooms, t);
});
files.MapDelete("/{id:guid}/comments/{thread:guid}/messages/{message:guid}", async (Guid id, Guid thread, Guid message, ClaimsPrincipal p, CommentService comments, RoomManager rooms) =>
    await CommentsChanged(id, rooms, await comments.DeleteMessageAsync(await Me(p), id, thread, message)));
// ---- components shared across files: linked libraries (a read-only copy of another file's approved components)
files.MapGet("/{id:guid}/libraries", async (Guid id, ClaimsPrincipal p, LibraryLinkService links) => Results.Ok(await links.ListAsync(await Me(p), id)));
files.MapGet("/{id:guid}/libraries/sources", async (Guid id, ClaimsPrincipal p, LibraryLinkService links) => Results.Ok(await links.SourcesAsync(await Me(p), id)));
files.MapPost("/{id:guid}/libraries/{source:guid}", async (Guid id, Guid source, ClaimsPrincipal p, LibraryLinkService links, CancellationToken ct) =>
    Results.Ok(await links.LinkAsync(await Me(p), id, source, ct)));
files.MapDelete("/{id:guid}/libraries/{source:guid}", async (Guid id, Guid source, ClaimsPrincipal p, LibraryLinkService links) =>
{
    await links.UnlinkAsync(await Me(p), id, source);
    return Results.NoContent();
});
files.MapPost("/{id:guid}/duplicate", async (Guid id, ClaimsPrincipal p, FileService svc) => Results.Ok(await svc.DuplicateAsync(await Editor(p), id)));
// The document: the draft for people who design, the approved version for viewers (and for ?version=approved).
files.MapGet("/{id:guid}/document", async (Guid id, string? version, int? n, ClaimsPrincipal p, RoomManager rooms, ApprovalStore approvals, HistoryService history) =>
{
    var me = await Me(p);
    _ = await store.GetFileAsync(id) ?? throw new ApiException(404, "There's no such file.");
    if (n is int number) return Results.Text((await history.GetAsync(id, number)).Json, "application/json");
    if (!Roles.CanEdit(me.Role) || version == "approved") return Results.Text((await approvals.GetAsync(id)).Json, "application/json");
    return Results.Text(await rooms.ReadJsonAsync(id), "application/json");
});

// ---- approved versions: every one is kept; look, compare, restore
files.MapGet("/{id:guid}/versions", async (Guid id, HistoryService history) =>
{
    var reviews = (await store.ListReviewsAsync(id)).ToDictionary(r => r.Id);
    return Results.Ok((await history.ListAsync(id)).Select(v => new
    {
        v.Number, v.ApprovedUtc, v.ApprovedBy, v.Note, v.Parts, v.RestoredFrom, v.ReviewId,
        review = v.ReviewId is { } rid && reviews.TryGetValue(rid, out var r) ? new { r.Number, r.Title, r.RequestedBy } : null,
    }));
});
files.MapGet("/{id:guid}/versions/{n:int}", async (Guid id, int n, HistoryService history, ApprovalStore approvals) =>
{
    var (before, after, changes) = await history.ChangesAsync(id, n);
    return Results.Ok(new { number = after.Number, previous = before?.Number, current = (await approvals.GetAsync(id)).Number, changes });
});
files.MapPost("/{id:guid}/versions/{n:int}/restore", async (Guid id, int n, RestoreRequest req, ClaimsPrincipal p, HistoryService history) =>
{
    var v = await history.RestoreAsync(await Me(p), id, n, req.Parts, req.Note, req.ResetDraft);
    return Results.Ok(new { v.Number, v.ApprovedUtc, v.ApprovedBy, v.Note, v.Parts, v.RestoredFrom });
});

// ---- drafts, reviews and approvals
files.MapGet("/{id:guid}/approved", async (Guid id, ApprovalStore approvals) =>
{
    var a = await approvals.GetAsync(id);
    return Results.Ok(new { a.Number, a.ApprovedUtc, a.ApprovedBy, a.ReviewId });
});
files.MapGet("/{id:guid}/changes", async (Guid id, ClaimsPrincipal p, ReviewService reviews) =>
{
    var me = await Me(p);
    if (!Roles.CanEdit(me.Role)) throw new ApiException(403, "Viewers see the approved version only.");
    var (approved, changes) = await reviews.ChangesAsync(id);
    var open = (await store.ListReviewsAsync(id)).Where(r => r.Status is ReviewStatus.Open or ReviewStatus.ChangesRequested).Select(r => ReviewView.Summary(r, me)).ToList();
    return Results.Ok(new { approved = new { approved.Number, approved.ApprovedUtc, approved.ApprovedBy }, changes = changes.Select(c => new { c.Part, c.Added, c.Changed, c.Removed, c.Items, canSend = me.CanWorkOn(c.Part) }), openReviews = open });
});
files.MapPost("/{id:guid}/reviews", async (Guid id, ReviewRequest req, ClaimsPrincipal p, ReviewService reviews) =>
    Results.Ok(ReviewView.Summary(await reviews.CreateAsync(await Me(p), id, req.Title, req.Note, req.Scopes, req.ReviewerIds), await Me(p))));

var reviewsApi = api.MapGroup("/reviews").RequireAuthorization();
// A review of a file someone can't see (a private project's) doesn't exist for them.
reviewsApi.AddEndpointFilter(async (ctx, next) =>
{
    if (ctx.HttpContext.Request.RouteValues.TryGetValue("id", out var raw) && Guid.TryParse(raw?.ToString(), out var rid)
        && await store.GetReviewAsync(rid) is { } review && !await FileVisibility.CanSeeAsync(store, await Me(ctx.HttpContext.User), review.FileId))
        throw new ApiException(404, "There's no such review.");
    return await next(ctx);
});
reviewsApi.MapGet("", async (Guid? fileId, ClaimsPrincipal p) =>
{
    var me = await Me(p);
    var names = (await FileVisibility.VisibleAsync(store, me)).ToDictionary(f => f.Id, f => f.Name);
    return Results.Ok((await store.ListReviewsAsync(fileId)).Where(r => names.ContainsKey(r.FileId) && ReviewService.CanView(me, r))
        .Select(r => ReviewView.Summary(r, me, names[r.FileId])));
});
reviewsApi.MapGet("/{id:guid}", async (Guid id, ClaimsPrincipal p, ReviewService reviews, ApprovalStore approvals) =>
{
    var me = await Me(p);
    var r = await reviews.GetAsync(me, id);
    var file = await store.GetFileAsync(r.FileId);
    var people = (await store.ListUsersAsync()).ToDictionary(u => u.Id);
    var approved = await approvals.GetAsync(r.FileId);
    var changes = Parts.Diff(Document.FromJson(approved.Json), Document.FromJson(r.SnapshotJson)).Where(c => r.Scopes.Contains(c.Part)).ToList();
    return Results.Ok(new
    {
        summary = ReviewView.Summary(r, me, file?.Name),
        events = r.Events,
        reviewers = r.ReviewerIds.Where(people.ContainsKey).Select(i => new { id = i, name = ReviewService.Display(people[i]), role = people[i].Role }),
        changes = r.Status is ReviewStatus.Approved ? [] : changes,
        approvedNow = approved.Number,
    });
});
// Before and after for the side-by-side view (after = the approved version with this review's parts as proposed).
reviewsApi.MapGet("/{id:guid}/documents", async (Guid id, ClaimsPrincipal p, ReviewService reviews) =>
{
    var me = await Me(p);
    var r = await reviews.GetAsync(me, id);
    if (r.Status == ReviewStatus.Approved) return Results.Ok(new { before = (JsonNode?)null, after = JsonNode.Parse(r.SnapshotJson), mergeError = (string?)null });
    try
    {
        var (before, after) = await reviews.PreviewAsync(me, id);
        return Results.Ok(new { before = JsonNode.Parse(before.Json), after = (JsonNode?)after.ToJsonObject(), mergeError = (string?)null });
    }
    catch (DocumentException e) { return Results.Ok(new { before = (JsonNode?)null, after = JsonNode.Parse(r.SnapshotJson), mergeError = (string?)e.Message }); }
});
reviewsApi.MapPost("/{id:guid}/comments", async (Guid id, ReviewNote req, ClaimsPrincipal p, ReviewService reviews) => Results.Ok(ReviewView.Summary(await reviews.CommentAsync(await Me(p), id, req.Text), await Me(p))));
reviewsApi.MapPost("/{id:guid}/share", async (Guid id, ReviewRequest req, ClaimsPrincipal p, ReviewService reviews) => Results.Ok(ReviewView.Summary(await reviews.ShareAsync(await Me(p), id, req.ReviewerIds), await Me(p))));
reviewsApi.MapPost("/{id:guid}/update", async (Guid id, ReviewNote req, ClaimsPrincipal p, ReviewService reviews) => Results.Ok(ReviewView.Summary(await reviews.UpdateAsync(await Me(p), id, req.Text), await Me(p))));
reviewsApi.MapPost("/{id:guid}/withdraw", async (Guid id, ClaimsPrincipal p, ReviewService reviews) => Results.Ok(ReviewView.Summary(await reviews.WithdrawAsync(await Me(p), id), await Me(p))));
reviewsApi.MapPost("/{id:guid}/request-changes", async (Guid id, ReviewNote req, ClaimsPrincipal p, ReviewService reviews) => Results.Ok(ReviewView.Summary(await reviews.RequestChangesAsync(await Me(p), id, req.Text), await Me(p))));
reviewsApi.MapPost("/{id:guid}/approve", async (Guid id, ReviewNote req, ClaimsPrincipal p, ReviewService reviews) =>
{
    var me = await Me(p);
    var (r, approved) = await reviews.ApproveAsync(me, id, req.Text);
    return Results.Ok(new { summary = ReviewView.Summary(r, me), approved = new { approved.Number, approved.ApprovedUtc, approved.ApprovedBy } });
});
files.MapPost("/{id:guid}/assets", async (Guid id, HttpRequest request, ClaimsPrincipal p, FileService svc) =>
{
    await Editor(p);
    var form = await request.ReadFormAsync();
    var upload = form.Files.FirstOrDefault() ?? throw new ApiException(400, "Send an image.");
    return Results.Ok(await svc.AddImageAsync(id, upload, config.GetValue("Atelier:MaxImageMegabytes", 15)));
}).DisableAntiforgery();
files.MapPut("/{id:guid}/thumbnail", async (Guid id, string? version, HttpRequest request, ClaimsPrincipal p, FileService svc) =>
{
    var me = await Editor(p);
    var approved = version == "approved";
    if (approved && !Roles.CanApprove(me.Role)) throw new ApiException(403, "Only approvers set the approved version's picture.");
    using var ms = new MemoryStream();
    await request.Body.CopyToAsync(ms);
    await svc.SetThumbnailAsync(id, ms.ToArray(), approved);
    return Results.NoContent();
});
api.MapGet("/assets/{id:guid}", async (Guid id, HttpContext http) =>
{
    var a = await store.GetAssetAsync(id) ?? throw new ApiException(404, "There's no such image.");
    if (!await FileVisibility.CanSeeAsync(store, await Me(http.User), a.FileId)) throw new ApiException(404, "There's no such image.");
    http.Response.Headers.CacheControl = "private, max-age=31536000, immutable";
    http.Response.Headers.ContentSecurityPolicy = "default-src 'none'; sandbox";
    return Results.File(a.Data, a.ContentType);
}).RequireAuthorization();

// ---- published library (what programs such as Keystone read over MCP)
files.MapGet("/{id:guid}/library", async (Guid id) =>
{
    var lib = await store.GetLibraryAsync(id);
    return lib is null ? Results.Ok(new { version = 0 }) : Results.Ok(new { lib.Version, lib.PublishedUtc, lib.PublishedBy, lib.ApprovedVersion, components = (System.Text.Json.Nodes.JsonNode.Parse(lib.Json)?["components"] as System.Text.Json.Nodes.JsonArray)?.Count ?? 0 });
});
files.MapPut("/{id:guid}/library", async (Guid id, HttpRequest request, ClaimsPrincipal p, LibraryService libraries, ApprovalStore approvals) =>
{
    var user = await Me(p);
    if (!Roles.CanApprove(user.Role)) throw new ApiException(403, "Only approvers and admins publish. Ask for a review of your changes.");
    if (request.ContentLength > LibraryService.MaxBytes) throw new ApiException(413, "The library is over 8 MB.");
    var body = await System.Text.Json.Nodes.JsonNode.ParseAsync(request.Body) as System.Text.Json.Nodes.JsonObject ?? throw new ApiException(400, "Send the library as a JSON object.");
    var approvedNow = (await approvals.GetAsync(id)).Number;
    if (body["approvedVersion"]?.GetValueKind() != System.Text.Json.JsonValueKind.Number || body["approvedVersion"]!.GetValue<int>() != approvedNow)
        throw new ApiException(409, $"Libraries are built from the approved version (now version {approvedNow}). Reload and publish again.");
    try { var lib = await libraries.PublishAsync(id, user, body); return Results.Ok(new { lib.Version, lib.PublishedUtc, lib.PublishedBy, lib.ApprovedVersion }); }
    catch (ArgumentException e) { throw new ApiException(400, e.Message); }
    catch (KeyNotFoundException e) { throw new ApiException(404, e.Message); }
});

// ---- access tokens: read-only keys for programs; everyone manages their own, Admins see all
var tokens = api.MapGroup("/tokens").RequireAuthorization();
tokens.MapGet("", async (ClaimsPrincipal p) =>
{
    var me = await Me(p);
    var people = (await store.ListUsersAsync()).ToDictionary(u => u.Id);
    return Results.Ok((await store.ListTokensAsync()).Where(t => t.UserId == me.Id || me.Role == Roles.Admin).OrderByDescending(t => t.CreatedUtc)
        .Select(t => new { t.Id, t.Name, t.Prefix, t.CreatedUtc, t.LastUsedUtc, t.ExpiresUtc, owner = people.TryGetValue(t.UserId, out var u) ? LibraryService.Display(u) : "?", mine = t.UserId == me.Id }));
});
tokens.MapPost("", async (TokenRequest req, ClaimsPrincipal p, AccessTokenService svc) =>
{
    try { var (t, secret) = await svc.CreateAsync(await Me(p), req.Name ?? "", req.ExpiresInDays); return Results.Ok(new { t.Id, t.Name, t.Prefix, t.ExpiresUtc, token = secret }); }
    catch (ArgumentException e) { throw new ApiException(400, e.Message); }
});
tokens.MapDelete("/{id:guid}", async (Guid id, ClaimsPrincipal p) =>
{
    var me = await Me(p);
    var t = (await store.ListTokensAsync()).FirstOrDefault(x => x.Id == id) ?? throw new ApiException(404, "There's no such token.");
    if (t.UserId != me.Id && me.Role != Roles.Admin) throw new ApiException(403, "That isn't your token.");
    await store.DeleteTokenAsync(id);
    return Results.NoContent();
});

// ---- MCP (Model Context Protocol, Streamable HTTP): read-only, access tokens only (never the sign-in cookie)
app.MapPost("/mcp", async (HttpContext http, AccessTokenService tokenSvc, AtelierMcpServer mcp) =>
{
    // Browsers on other sites must not reach this (DNS rebinding): a request with an Origin must come from this host.
    var origin = http.Request.Headers.Origin.ToString();
    if (origin.Length > 0 && (!Uri.TryCreate(origin, UriKind.Absolute, out var o) || !string.Equals(o.Authority, http.Request.Host.Value, StringComparison.OrdinalIgnoreCase)))
        return Results.Json(new { title = "Cross-site requests aren't allowed." }, statusCode: 403);
    var auth = http.Request.Headers.Authorization.ToString();
    var who = auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase) ? await tokenSvc.ValidateAsync(auth[7..].Trim()) : null;
    if (who is null)
    {
        http.Response.Headers.WWWAuthenticate = "Bearer realm=\"atelier\"";
        return Results.Json(new { title = "Send an Atelier access token: Authorization: Bearer atk_…" }, statusCode: 401);
    }
    if (http.Request.ContentLength > 1_000_000) return Results.Json(new { title = "Request too large." }, statusCode: 413);
    System.Text.Json.Nodes.JsonNode? msg;
    try { msg = await System.Text.Json.Nodes.JsonNode.ParseAsync(http.Request.Body); }
    catch (System.Text.Json.JsonException) { return Results.Json(new { jsonrpc = "2.0", id = (string?)null, error = new { code = -32700, message = "Parse error." } }); }
    if (msg is System.Text.Json.Nodes.JsonArray) return Results.Json(new { jsonrpc = "2.0", id = (string?)null, error = new { code = -32600, message = "Send one message per request (no batches)." } });
    var reply = await mcp.HandleAsync(msg, who.Value.User, http.RequestAborted);
    if (reply is null) return Results.Accepted();
    http.Response.Headers.CacheControl = "no-store";
    return Results.Content(reply.ToJsonString(), "application/json");
}).RequireRateLimiting("mcp");
app.MapMethods("/mcp", ["GET", "DELETE"], () => Results.StatusCode(405));

// ---- live editing: one WebSocket per open file
app.Map("/ws/files/{id:guid}", async (Guid id, HttpContext http, RoomManager rooms) =>
{
    if (!http.WebSockets.IsWebSocketRequest) { http.Response.StatusCode = 400; return; }
    if (http.User.Identity?.IsAuthenticated != true) { http.Response.StatusCode = 401; return; }
    // Browsers send cookies with cross-site WebSocket requests, so only this site's pages may connect.
    var origin = http.Request.Headers.Origin.ToString();
    if (origin.Length > 0 && (!Uri.TryCreate(origin, UriKind.Absolute, out var o) || !string.Equals(o.Authority, http.Request.Host.Value, StringComparison.OrdinalIgnoreCase)))
    {
        http.Response.StatusCode = 403;
        return;
    }
    var user = await Me(http.User);
    if (!await FileVisibility.CanSeeAsync(store, user, id)) { http.Response.StatusCode = 404; return; }
    // Viewers (and anyone asking for ?version=approved) get the approved version, read-only and without the live room.
    if (!Roles.CanEdit(user.Role) || http.Request.Query["version"] == "approved")
    {
        var approved = int.TryParse(http.Request.Query["n"], out var number)
            ? await store.GetApprovedAsync(id, number) ?? await http.RequestServices.GetRequiredService<ApprovalStore>().GetAsync(id)
            : await http.RequestServices.GetRequiredService<ApprovalStore>().GetAsync(id);
        using var ro = await http.WebSockets.AcceptWebSocketAsync();
        var view = new SocketConnection(ro, user, null, readOnly: true);
        var loop = view.RunAsync(http.RequestAborted);
        view.Send(Room.StaticInit(Document.FromJson(approved.Json), view, approved.Number).ToJsonString());
        try
        {
            await foreach (var text in view.ReadAsync(http.RequestAborted))
                if (text.Contains("\"ping\"")) view.Send("{\"t\":\"pong\"}");
                else if (text.Contains("\"ops\"") && (JsonNode.Parse(text) as JsonObject)?["batch"] is { } b)
                    view.Send(new JsonObject { ["t"] = "reject", ["batch"] = b.ToString(), ["reason"] = "This is the approved version: it can't be changed here." }.ToJsonString());
        }
        catch (OperationCanceledException) { }
        catch (WebSocketException) { }
        catch (System.Text.Json.JsonException) { }
        finally { view.Complete(); try { await loop; } catch { } }
        return;
    }
    var siteNames = (await store.ListSitesAsync()).ToDictionary(x => x.Key, x => x.Name);
    var room = await rooms.OpenAsync(id);
    using var socket = await http.WebSockets.AcceptWebSocketAsync();
    var conn = new SocketConnection(socket, user, new Guards(new SiteGuard(user, siteNames), new LibraryGuard()));
    var writer = conn.RunAsync(http.RequestAborted);
    await room.JoinAsync(conn);
    try
    {
        await foreach (var text in conn.ReadAsync(http.RequestAborted))
        {
            JsonObject? msg;
            try { msg = JsonNode.Parse(text) as JsonObject; } catch { msg = null; }
            switch (msg?["t"]?.GetValue<string>())
            {
                case "ops" when msg["ops"] is JsonArray ops:
                    await room.SubmitAsync(conn, msg["batch"]?.ToString() ?? "", ops);
                    break;
                case "presence" when msg["presence"] is JsonObject presence:
                    room.Presence(conn, presence);
                    break;
                case "ping":
                    conn.Send("{\"t\":\"pong\"}");
                    break;
            }
        }
    }
    catch (OperationCanceledException) { }
    catch (WebSocketException) { }
    finally
    {
        await room.LeaveAsync(conn);
        await rooms.CloseIfEmptyAsync(room);
        conn.Complete();
        try { await writer; } catch { }
    }
});

// The single-page app: any other path that isn't a file gets index.html.
app.MapFallback(async http =>
{
    if (http.Request.Path.StartsWithSegments("/api") || http.Request.Path.StartsWithSegments("/ws")) { http.Response.StatusCode = 404; return; }
    var index = Path.Combine(app.Environment.WebRootPath ?? "wwwroot", "index.html");
    if (!File.Exists(index)) { await http.Response.WriteAsync("Build the editor first: cd web && npm run build"); return; }
    http.Response.ContentType = "text/html; charset=utf-8";
    http.Response.Headers.CacheControl = "no-cache";
    await http.Response.SendFileAsync(index);
});

app.Run();

async Task<User> Me(ClaimsPrincipal p) =>
    Guid.TryParse(p.FindFirstValue(ClaimTypes.NameIdentifier), out var id) && await store.GetUserAsync(id) is { Enabled: true } u ? u : throw new ApiException(401, "Please sign in.");

async Task<string> SiteAccessAsync(List<string>? wanted)
{
    if (wanted is null || wanted.Contains("*")) return "*";
    var known = (await store.ListSitesAsync()).Select(x => x.Key).Append(Site.Shared).ToHashSet();
    var keep = wanted.Select(w => w.Trim()).Where(known.Contains).Distinct().ToList();
    return keep.Count == 0 ? "" : string.Join(",", keep);
}

static string CleanEmail(string? email)
{
    var e = (email ?? "").Trim();
    if (e.Length == 0) return "";
    if (e.Length > 320 || !System.Net.Mail.MailAddress.TryCreate(e, out var a) || a.Address != e) throw new ApiException(400, "That email address doesn't look right.");
    return e;
}

static string FontFileName(BrandFont f) =>
    $"{System.Text.RegularExpressions.Regex.Replace(f.Family, "[^A-Za-z0-9]+", "-").Trim('-')}-{f.Weight}{(f.Style == "italic" ? "-italic" : "")}{BrandFont.Formats[f.Format].Ext}";

static string SiteName(string? name, string key) { var n = (name ?? "").Trim(); return n.Length == 0 ? key : n.Length > 200 ? n[..200] : n; }

async Task<User> Editor(ClaimsPrincipal p)
{
    var u = await Me(p);
    return Roles.CanEdit(u.Role) ? u : throw new ApiException(403, "Viewers can't change files.");
}

public partial class Program;

namespace Atelier.Server
{
    public sealed class ApiException(int status, string message) : Exception(message) { public int Status { get; } = status; }

    public sealed record LoginRequest(string? UserName, string? Password);
    public sealed record PasswordRequest(string? Current, string? Password);
    public sealed record UserRequest(string? UserName, string? FullName, string? Role, string? Password, bool? Enabled, List<string>? Sites, string? Email = null);
    public sealed record MyNotificationsRequest(string? Email, bool? EmailNotifications);
    public sealed record ReadRequest(List<Guid>? Ids);
    public sealed record TestRequest(Guid? WebhookId);
    public sealed record RestoreRequest(List<string>? Parts, string? Note, bool ResetDraft);
    public sealed record SiteRequest(string? Key, string? Name, string? Description);
    public sealed record ReviewRequest(string? Title, string? Note, List<string>? Scopes, List<Guid>? ReviewerIds);
    public sealed record ReviewNote(string? Text);

    public static class ReviewView
    {
        public static object Summary(Review r, User me, string? fileName = null) => new
        {
            r.Id, r.FileId, fileName, r.Number, r.Title, r.Note, r.Scopes, r.Status, r.RequestedById, r.RequestedBy, r.ReviewerIds,
            r.CreatedUtc, r.UpdatedUtc, r.BaseApproved, r.ApprovedNumber, comments = r.Events.Count(e => e.Kind == "comment"),
            canDecide = r.Status == ReviewStatus.Open && ReviewService.CanDecide(me, r),
            canUpdate = r.Status is ReviewStatus.Open or ReviewStatus.ChangesRequested && (r.RequestedById == me.Id || me.Role == Roles.Admin),
            waitingForMe = r.Status == ReviewStatus.Open && r.RequestedById != me.Id && (r.ReviewerIds.Contains(me.Id) || ReviewService.CanDecide(me, r)),
        };
    }
    public sealed record FileRequest(string? Name, Guid? ProjectId = null);
    public sealed record MoveRequest(Guid? ProjectId);
    public sealed record CommentRequest(string? Text, string? PageId, string? NodeId, double? X, double? Y, List<Guid>? Mentions, bool? Resolved, double? PageX = null, double? PageY = null);
    public sealed record ProjectRequest(string? Name, string? Description, bool? Private, List<Guid>? MemberIds);
    public static class ProjectView
    {
        public static object Of(Project x, User me, int files, IReadOnlyDictionary<Guid, User> people) => new
        {
            x.Id, x.Name, x.Description, x.Private, x.CreatedUtc, x.UpdatedUtc, files,
            createdBy = people.TryGetValue(x.CreatedBy, out var c) ? LibraryService.Display(c) : "",
            members = x.MemberIds.Where(people.ContainsKey).Select(i => new { id = i, name = LibraryService.Display(people[i]), role = people[i].Role }),
            canManage = x.CanManage(me),
        };
    }
    public sealed record WebsiteImportRequest(string? Url, int? Pages, string? Name, bool? Fonts, Guid? ProjectId = null);
    public sealed record FigmaImportRequest(string? Link, string? Token, string? Name, System.Text.Json.Nodes.JsonObject? Variables = null, Guid? ProjectId = null);
    public sealed record FigmaUpdateRequest(string? Token, System.Text.Json.Nodes.JsonObject? Variables = null);
    public sealed record TokenRequest(string? Name, int? ExpiresInDays);
    public sealed record UserView(Guid Id, string UserName, string FullName, string Role, string Color, bool Enabled, IReadOnlyList<string> Sites, string Email, bool EmailNotifications)
    {
        public static UserView Of(User u) => new(u.Id, u.UserName, u.FullName, u.Role, u.Color, u.Enabled, u.SiteList, u.Email, u.EmailNotifications);
    }

    /// <summary>A WebSocket as a room connection: messages queue in a channel and one loop writes them, so a slow client never holds up the room.</summary>
    public sealed class SocketConnection(WebSocket socket, User user, IEditGuard? guard = null, bool readOnly = false) : IRoomConnection
    {
        public IEditGuard? Guard { get; } = guard;
        private readonly Channel<string> _out = Channel.CreateBounded<string>(new BoundedChannelOptions(5000) { FullMode = BoundedChannelFullMode.DropWrite });
        public string ConnectionId { get; } = Guid.NewGuid().ToString("N")[..12];
        public User User { get; } = user;
        public bool CanEdit => !readOnly && Roles.CanEdit(User.Role);
        private bool _overflow;

        public void Send(string json)
        {
            // A client that falls 5000 messages behind has a stale view: close it and let it reload.
            if (!_out.Writer.TryWrite(json) && !_overflow) { _overflow = true; _out.Writer.TryComplete(); }
        }

        public void Complete() => _out.Writer.TryComplete();

        public async Task RunAsync(CancellationToken ct)
        {
            await foreach (var msg in _out.Reader.ReadAllAsync(ct))
                await socket.SendAsync(Encoding.UTF8.GetBytes(msg), WebSocketMessageType.Text, true, ct);
            if (socket.State == WebSocketState.Open)
                await socket.CloseAsync(_overflow ? WebSocketCloseStatus.PolicyViolation : WebSocketCloseStatus.NormalClosure, _overflow ? "behind" : "bye", ct);
        }

        public async IAsyncEnumerable<string> ReadAsync([System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct)
        {
            var buffer = new byte[64 * 1024];
            using var ms = new MemoryStream();
            while (socket.State == WebSocketState.Open && !ct.IsCancellationRequested)
            {
                var r = await socket.ReceiveAsync(buffer, ct);
                if (r.MessageType == WebSocketMessageType.Close) yield break;
                ms.Write(buffer, 0, r.Count);
                if (ms.Length > 8 * 1024 * 1024) yield break;   // 8 MB per message at most
                if (!r.EndOfMessage) continue;
                yield return Encoding.UTF8.GetString(ms.GetBuffer(), 0, (int)ms.Length);
                ms.SetLength(0);
            }
        }
    }
}
