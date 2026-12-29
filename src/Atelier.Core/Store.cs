using System.Security.Cryptography;
using System.Text.Json;

namespace Atelier.Core;

public static class Roles
{
    /// <summary>Everything: users, sites, approving and publishing.</summary>
    public const string Admin = "Admin";
    /// <summary>Designs, and approves other people's review requests (then the changes are published).</summary>
    public const string Approver = "Approver";
    /// <summary>Designs in the draft and asks for reviews; can't approve or publish.</summary>
    public const string Designer = "Designer";
    /// <summary>Sees the approved version only; can comment on reviews shared with them.</summary>
    public const string Viewer = "Viewer";
    /// <summary>The old name of Designer (stores from before approvals are moved over at start-up).</summary>
    public const string LegacyEditor = "Editor";
    public static readonly string[] All = [Admin, Approver, Designer, Viewer];
    public static bool CanEdit(string role) => role is Admin or Approver or Designer;
    public static bool CanApprove(string role) => role is Admin or Approver;
}

/// <summary>
/// A site of a multi-site implementation (like Keystone's site definitions). A file's pages belong to the shared design system
/// or to one site; each site can override token values. Admins decide which sites each person may work on.
/// </summary>
public sealed class Site
{
    /// <summary>The site's key: lower-case letters, digits and dashes ("shared" is taken by the shared design system).</summary>
    public string Key { get; set; } = "";
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public DateTime CreatedUtc { get; set; } = DateTime.UtcNow;

    public const string Shared = "shared";
    public static bool ValidKey(string? key) => key is { Length: >= 2 and <= 40 } k && k != Shared && k[0] is >= 'a' and <= 'z'
        && k.All(c => c is >= 'a' and <= 'z' or >= '0' and <= '9' or '-');
}

public sealed class User
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string UserName { get; set; } = "";
    public string FullName { get; set; } = "";
    public string Role { get; set; } = Roles.Designer;
    public string PasswordHash { get; set; } = "";
    /// <summary>The colour of this person's cursor and selection for others.</summary>
    public string Color { get; set; } = "#2563eb";
    public bool Enabled { get; set; } = true;
    public DateTime CreatedUtc { get; set; } = DateTime.UtcNow;
    /// <summary>What this person may design and approve: "*" for everything, else site keys and "shared" (the shared design system), comma-separated.</summary>
    public string Sites { get; set; } = "*";
    /// <summary>Where notification emails go (empty: none).</summary>
    public string Email { get; set; } = "";
    /// <summary>Whether this person wants notifications by email too (they always see them in Atelier).</summary>
    public bool EmailNotifications { get; set; } = true;

    [System.Text.Json.Serialization.JsonIgnore] public bool AllSites => Role == Roles.Admin || Sites.Trim() == "*";
    [System.Text.Json.Serialization.JsonIgnore] public IReadOnlyList<string> SiteList => AllSites ? ["*"] : Sites.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    /// <summary>Whether this person may change (or approve) the part of a file that <paramref name="owner"/> names: "shared" or a site key.</summary>
    public bool CanWorkOn(string owner) => AllSites || SiteList.Contains(owner);
}

public sealed class DesignFile
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "Untitled";
    public Guid CreatedBy { get; set; }
    public DateTime CreatedUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedUtc { get; set; } = DateTime.UtcNow;
    public string UpdatedBy { get; set; } = "";
    /// <summary>A small picture of the first page, for the file list (an asset of the file).</summary>
    public Guid? ThumbnailId { get; set; }
    /// <summary>The same picture of the approved version: what viewers see in the file list.</summary>
    public Guid? ApprovedThumbnailId { get; set; }
    /// <summary>The project the file is in (null: none, so everyone with access to Atelier sees it).</summary>
    public Guid? ProjectId { get; set; }
}

/// <summary>
/// A group of files, such as one client or product. Open projects are seen by everyone; a private one only by its members and
/// Admins. Seeing a file is the first check: roles and site access still decide what someone may do in it.
/// </summary>
public sealed class Project
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    /// <summary>Only members (and Admins) see it and its files.</summary>
    public bool Private { get; set; }
    public List<Guid> MemberIds { get; set; } = [];
    public Guid CreatedBy { get; set; }
    public DateTime CreatedUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedUtc { get; set; } = DateTime.UtcNow;

    public bool CanSee(User user) => !Private || user.Role == Roles.Admin || MemberIds.Contains(user.Id);
    /// <summary>Renaming, changing who sees it and deleting: Admins and whoever made it.</summary>
    public bool CanManage(User user) => user.Role == Roles.Admin || (CreatedBy == user.Id && Roles.CanEdit(user.Role));
}

/// <summary>Who sees which files: a file is seen when it's in no project or in a project the person can see.</summary>
public static class FileVisibility
{
    public static bool CanSee(User user, DesignFile file, IReadOnlyDictionary<Guid, Project> projects) =>
        file.ProjectId is not { } pid || !projects.TryGetValue(pid, out var p) || p.CanSee(user);

    public static async Task<Dictionary<Guid, Project>> ProjectsAsync(IAtelierStore store, CancellationToken ct = default) =>
        (await store.ListProjectsAsync(ct)).ToDictionary(p => p.Id);

    public static async Task<bool> CanSeeAsync(IAtelierStore store, User user, Guid fileId, CancellationToken ct = default) =>
        await store.GetFileAsync(fileId, ct) is { } f && (f.ProjectId is null || CanSee(user, f, await ProjectsAsync(store, ct)));

    /// <summary>The files this person sees.</summary>
    public static async Task<List<DesignFile>> VisibleAsync(IAtelierStore store, User user, CancellationToken ct = default)
    {
        var projects = await ProjectsAsync(store, ct);
        return (await store.ListFilesAsync(ct)).Where(f => CanSee(user, f, projects)).ToList();
    }
}

public sealed class Asset
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid FileId { get; set; }
    public string ContentType { get; set; } = "image/png";
    public byte[] Data { get; set; } = [];
    public int Width { get; set; }
    public int Height { get; set; }
    public DateTime CreatedUtc { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// A brand font face uploaded by an Admin (one family, weight and style per upload). Every file can use it; Atelier serves it from
/// its own address, so the Content-Security-Policy stays as strict as before.
/// </summary>
public sealed class BrandFont
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Family { get; set; } = "";
    /// <summary>100–900.</summary>
    public int Weight { get; set; } = 400;
    /// <summary>"normal" or "italic".</summary>
    public string Style { get; set; } = "normal";
    /// <summary>"woff2", "woff", "truetype" or "opentype" (the CSS format names).</summary>
    public string Format { get; set; } = "woff2";
    public int Bytes { get; set; }
    public string UploadedBy { get; set; } = "";
    public DateTime CreatedUtc { get; set; } = DateTime.UtcNow;
    /// <summary>The font file (empty in lists).</summary>
    [System.Text.Json.Serialization.JsonIgnore] public byte[] Data { get; set; } = [];

    public static readonly Dictionary<string, (string Ext, string Mime)> Formats = new()
    {
        ["woff2"] = (".woff2", "font/woff2"), ["woff"] = (".woff", "font/woff"), ["truetype"] = (".ttf", "font/ttf"), ["opentype"] = (".otf", "font/otf"),
    };

    /// <summary>The format from the file's own bytes (its name and the browser's claimed type are ignored); null if it isn't a font.</summary>
    public static string? Sniff(byte[] d)
    {
        if (d.Length < 12) return null;
        var tag = System.Text.Encoding.ASCII.GetString(d, 0, 4);
        return tag switch
        {
            "wOF2" => "woff2",
            "wOFF" => "woff",
            "OTTO" => "opentype",
            "true" => "truetype",
            _ when d[0] == 0 && d[1] == 1 && d[2] == 0 && d[3] == 0 => "truetype",
            _ => null,
        };
    }

    /// <summary>A family name safe to put in CSS and markup: letters, digits, spaces, dashes and underscores, up to 60.</summary>
    public static string? CleanFamily(string? family)
    {
        var f = System.Text.RegularExpressions.Regex.Replace((family ?? "").Trim(), @"\s+", " ");
        return f.Length is >= 1 and <= 60 && System.Text.RegularExpressions.Regex.IsMatch(f, @"^[\p{L}\p{N} _-]+$") ? f : null;
    }

    /// <summary>The @font-face rule for this face, with <paramref name="url"/> as its source.</summary>
    public string FontFace(string url) =>
        $"@font-face{{font-family:\"{Family}\";src:url(\"{url}\") format(\"{Format}\");font-weight:{Weight};font-style:{Style};font-display:swap}}";
}

/// <summary>Where users, files, documents and images are kept: a folder in development, SQL Server in production.</summary>
/// <summary>A read-only key for programs (MCP clients such as Keystone): only its SHA-256 hash is kept.</summary>
public sealed class AccessToken
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public string Name { get; set; } = "";
    public string Hash { get; set; } = "";
    /// <summary>The first characters, to tell tokens apart in lists ("atk_Ab12…").</summary>
    public string Prefix { get; set; } = "";
    public DateTime CreatedUtc { get; set; } = DateTime.UtcNow;
    public DateTime? LastUsedUtc { get; set; }
    public DateTime? ExpiresUtc { get; set; }
}

/// <summary>
/// A file's published library: its components (with content fields, HTML and CSS) and design tokens, as JSON, made by the
/// editor's "Publish library". Programs read this, never the live document, so they see a deliberate, versioned state.
/// </summary>
public sealed class PublishedLibrary
{
    public Guid FileId { get; set; }
    public int Version { get; set; }
    public DateTime PublishedUtc { get; set; } = DateTime.UtcNow;
    public string PublishedBy { get; set; } = "";
    public string Json { get; set; } = "{}";
    /// <summary>The approved version the library was built from.</summary>
    public int ApprovedVersion { get; set; }
}

/// <summary>
/// The approved version of a file: what viewers, the present view and the published library see. People design in the draft
/// (the live document); a review request that an approver approves copies its parts (the shared design system and/or sites)
/// into a new approved version.
/// </summary>
public sealed class ApprovedVersion
{
    public Guid FileId { get; set; }
    /// <summary>0 until something is approved (then the approved version is the file as it was created).</summary>
    public int Number { get; set; }
    public DateTime ApprovedUtc { get; set; } = DateTime.UtcNow;
    public string ApprovedBy { get; set; } = "";
    public Guid? ReviewId { get; set; }
    /// <summary>What the approver (or the person restoring) wrote.</summary>
    public string Note { get; set; } = "";
    /// <summary>The parts this version changed ("shared" and/or site keys); empty for a whole-file version.</summary>
    public List<string> Parts { get; set; } = [];
    /// <summary>Set when this version brought back an older one.</summary>
    public int? RestoredFrom { get; set; }
    public string Json { get; set; } = "";

    /// <summary>The same without the document (for lists).</summary>
    public ApprovedVersion Meta() => new() { FileId = FileId, Number = Number, ApprovedUtc = ApprovedUtc, ApprovedBy = ApprovedBy, ReviewId = ReviewId, Note = Note, Parts = Parts, RestoredFrom = RestoredFrom };
}

/// <summary>Something for one person to know about: shown under the bell, and emailed when they want that.</summary>
public sealed class Notification
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    /// <summary>review-requested, review-shared, review-comment, changes-requested, review-updated, review-approved, review-withdrawn, version-restored, test.</summary>
    public string Kind { get; set; } = "";
    public string Title { get; set; } = "";
    public string Text { get; set; } = "";
    /// <summary>A path in Atelier ("/reviews/…").</summary>
    public string Url { get; set; } = "";
    public string By { get; set; } = "";
    public DateTime CreatedUtc { get; set; } = DateTime.UtcNow;
    public DateTime? ReadUtc { get; set; }
}

/// <summary>An incoming webhook of a chat tool (Slack, Microsoft Teams) or any program, posted to on chosen events.</summary>
public sealed class Webhook
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string Url { get; set; } = "";
    /// <summary>slack (a "text" message), teams (an Adaptive Card, for a Teams workflow) or json (the event as JSON).</summary>
    public string Kind { get; set; } = "slack";
    /// <summary>Notification kinds to post; empty for all.</summary>
    public List<string> Events { get; set; } = [];
    public bool Enabled { get; set; } = true;
}

public static class ReviewStatus
{
    public const string Open = "Open", ChangesRequested = "ChangesRequested", Approved = "Approved", Withdrawn = "Withdrawn";
}

/// <summary>Something that happened on a review: a comment, an update or a decision.</summary>
public sealed class ReviewEvent
{
    public string Kind { get; set; } = "comment";   // comment | requested | updated | approved | changes-requested | withdrawn | reopened
    public Guid ById { get; set; }
    public string By { get; set; } = "";
    public string Text { get; set; } = "";
    public DateTime Utc { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// A designer's request to approve draft changes: a frozen copy of the draft (what the reviewers see and what is approved),
/// the parts of the file it covers, who's asked to look, and the conversation.
/// </summary>
public sealed class Review
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid FileId { get; set; }
    /// <summary>Numbered per file: "#3".</summary>
    public int Number { get; set; }
    public string Title { get; set; } = "";
    public string Note { get; set; } = "";
    /// <summary>"shared" and/or site keys.</summary>
    public List<string> Scopes { get; set; } = [];
    public string Status { get; set; } = ReviewStatus.Open;
    public Guid RequestedById { get; set; }
    public string RequestedBy { get; set; } = "";
    public List<Guid> ReviewerIds { get; set; } = [];
    public DateTime CreatedUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedUtc { get; set; } = DateTime.UtcNow;
    /// <summary>The draft when it was asked for (or last updated).</summary>
    public string SnapshotJson { get; set; } = "";
    /// <summary>The approved version the request was made against.</summary>
    public int BaseApproved { get; set; }
    public int? ApprovedNumber { get; set; }
    public List<ReviewEvent> Events { get; set; } = [];
}

public interface IAtelierStore
{
    Task InitializeAsync(CancellationToken ct = default);
    Task<bool> HasUsersAsync(CancellationToken ct = default);

    Task<User?> GetUserAsync(Guid id, CancellationToken ct = default);
    Task<User?> FindUserAsync(string userName, CancellationToken ct = default);
    Task<IReadOnlyList<User>> ListUsersAsync(CancellationToken ct = default);
    Task SaveUserAsync(User user, CancellationToken ct = default);
    Task DeleteUserAsync(Guid id, CancellationToken ct = default);

    Task<IReadOnlyList<DesignFile>> ListFilesAsync(CancellationToken ct = default);
    Task<DesignFile?> GetFileAsync(Guid id, CancellationToken ct = default);
    Task SaveFileAsync(DesignFile file, CancellationToken ct = default);
    /// <summary>Deletes the file with its document, history and images.</summary>
    Task DeleteFileAsync(Guid id, CancellationToken ct = default);

    /// <summary>The latest saved copy of a document (operations after it are in the log).</summary>
    Task<(long Version, string Json)?> GetSnapshotAsync(Guid fileId, CancellationToken ct = default);
    /// <summary>Saves a full copy and drops the logged operations it includes.</summary>
    Task SaveSnapshotAsync(Guid fileId, long version, string json, CancellationToken ct = default);
    /// <summary>One applied batch of operations, so nothing is lost between snapshots.</summary>
    Task AppendOpsAsync(Guid fileId, long version, string json, CancellationToken ct = default);
    Task<IReadOnlyList<(long Version, string Json)>> GetOpsAsync(Guid fileId, long afterVersion, CancellationToken ct = default);

    Task SaveAssetAsync(Asset asset, CancellationToken ct = default);
    Task<Asset?> GetAssetAsync(Guid id, CancellationToken ct = default);

    Task<IReadOnlyList<AccessToken>> ListTokensAsync(CancellationToken ct = default);
    Task SaveTokenAsync(AccessToken token, CancellationToken ct = default);
    Task DeleteTokenAsync(Guid id, CancellationToken ct = default);

    Task<PublishedLibrary?> GetLibraryAsync(Guid fileId, CancellationToken ct = default);
    Task SaveLibraryAsync(PublishedLibrary library, CancellationToken ct = default);

    Task<IReadOnlyList<Site>> ListSitesAsync(CancellationToken ct = default);
    Task SaveSiteAsync(Site site, CancellationToken ct = default);
    Task DeleteSiteAsync(string key, CancellationToken ct = default);

    Task<IReadOnlyList<CommentThread>> ListCommentsAsync(Guid fileId, CancellationToken ct = default);
    Task<CommentThread?> GetCommentAsync(Guid fileId, Guid id, CancellationToken ct = default);
    Task SaveCommentAsync(CommentThread thread, CancellationToken ct = default);
    Task DeleteCommentAsync(Guid fileId, Guid id, CancellationToken ct = default);

    /// <summary>Every brand font, without its file.</summary>
    Task<IReadOnlyList<BrandFont>> ListFontsAsync(CancellationToken ct = default);
    /// <summary>One brand font with its file.</summary>
    Task<BrandFont?> GetFontAsync(Guid id, CancellationToken ct = default);
    Task SaveFontAsync(BrandFont font, CancellationToken ct = default);
    Task DeleteFontAsync(Guid id, CancellationToken ct = default);

    Task<IReadOnlyList<Project>> ListProjectsAsync(CancellationToken ct = default);
    Task SaveProjectAsync(Project project, CancellationToken ct = default);
    /// <summary>Deletes the project; its files stay, in no project.</summary>
    Task DeleteProjectAsync(Guid id, CancellationToken ct = default);

    /// <summary>The latest approved version.</summary>
    Task<ApprovedVersion?> GetApprovedAsync(Guid fileId, CancellationToken ct = default);
    /// <summary>Saves a new approved version: it becomes the latest and joins the history.</summary>
    Task SaveApprovedAsync(ApprovedVersion approved, CancellationToken ct = default);
    /// <summary>Every approved version of a file, newest first, without their documents.</summary>
    Task<IReadOnlyList<ApprovedVersion>> ListApprovedAsync(Guid fileId, CancellationToken ct = default);
    Task<ApprovedVersion?> GetApprovedAsync(Guid fileId, int number, CancellationToken ct = default);

    Task<IReadOnlyList<Notification>> ListNotificationsAsync(Guid userId, int take, CancellationToken ct = default);
    Task SaveNotificationsAsync(IReadOnlyList<Notification> notifications, CancellationToken ct = default);
    /// <summary>Marks some (or, with null, all) of a person's notifications read.</summary>
    Task MarkNotificationsReadAsync(Guid userId, IReadOnlyCollection<Guid>? ids, CancellationToken ct = default);

    Task<IReadOnlyList<Webhook>> ListWebhooksAsync(CancellationToken ct = default);
    Task SaveWebhooksAsync(IReadOnlyList<Webhook> webhooks, CancellationToken ct = default);

    /// <summary>Reviews of one file, or of every file when <paramref name="fileId"/> is null.</summary>
    Task<IReadOnlyList<Review>> ListReviewsAsync(Guid? fileId, CancellationToken ct = default);
    Task<Review?> GetReviewAsync(Guid id, CancellationToken ct = default);
    Task SaveReviewAsync(Review review, CancellationToken ct = default);
}

/// <summary>A store in a folder: JSON files plus one operations log per document. For development and small teams.</summary>
public sealed class FileStore(string folder) : IAtelierStore
{
    private readonly SemaphoreSlim _gate = new(1, 1);
    private string P(params string[] parts) => Path.Combine([folder, .. parts]);

    public Task InitializeAsync(CancellationToken ct = default)
    {
        foreach (var d in new[] { "docs", "ops", "assets", "libraries", "approved", "reviews", "fonts", "comments" }) Directory.CreateDirectory(P(d));
        return Task.CompletedTask;
    }

    private async Task<List<T>> ReadListAsync<T>(string name, CancellationToken ct) =>
        File.Exists(P(name)) ? JsonSerializer.Deserialize<List<T>>(await File.ReadAllTextAsync(P(name), ct), Document.Json) ?? [] : [];

    private async Task WriteAsync(string path, string text, CancellationToken ct)
    {
        var tmp = path + ".tmp";
        await File.WriteAllTextAsync(tmp, text, ct);
        File.Move(tmp, path, overwrite: true);
    }

    private async Task<T> LockedAsync<T>(Func<Task<T>> f, CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try { return await f(); } finally { _gate.Release(); }
    }

    private Task LockedAsync(Func<Task> f, CancellationToken ct) => LockedAsync(async () => { await f(); return 0; }, ct);

    public async Task<bool> HasUsersAsync(CancellationToken ct = default) => (await ListUsersAsync(ct)).Count > 0;
    public async Task<User?> GetUserAsync(Guid id, CancellationToken ct = default) => (await ListUsersAsync(ct)).FirstOrDefault(u => u.Id == id);
    public async Task<User?> FindUserAsync(string userName, CancellationToken ct = default) =>
        (await ListUsersAsync(ct)).FirstOrDefault(u => string.Equals(u.UserName, userName, StringComparison.OrdinalIgnoreCase));
    public Task<IReadOnlyList<User>> ListUsersAsync(CancellationToken ct = default) =>
        LockedAsync(async () => (IReadOnlyList<User>)await ReadListAsync<User>("users.json", ct), ct);

    public Task SaveUserAsync(User user, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = await ReadListAsync<User>("users.json", ct);
        list.RemoveAll(u => u.Id == user.Id);
        list.Add(user);
        await WriteAsync(P("users.json"), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);

    public Task DeleteUserAsync(Guid id, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = await ReadListAsync<User>("users.json", ct);
        list.RemoveAll(u => u.Id == id);
        await WriteAsync(P("users.json"), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);

    public Task<IReadOnlyList<DesignFile>> ListFilesAsync(CancellationToken ct = default) =>
        LockedAsync(async () => (IReadOnlyList<DesignFile>)await ReadListAsync<DesignFile>("files.json", ct), ct);
    public async Task<DesignFile?> GetFileAsync(Guid id, CancellationToken ct = default) => (await ListFilesAsync(ct)).FirstOrDefault(f => f.Id == id);

    public Task SaveFileAsync(DesignFile file, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = await ReadListAsync<DesignFile>("files.json", ct);
        list.RemoveAll(f => f.Id == file.Id);
        list.Add(file);
        await WriteAsync(P("files.json"), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);

    public Task DeleteFileAsync(Guid id, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = await ReadListAsync<DesignFile>("files.json", ct);
        list.RemoveAll(f => f.Id == id);
        await WriteAsync(P("files.json"), JsonSerializer.Serialize(list, Document.Json), ct);
        foreach (var f in new[] { P("docs", $"{id:N}.json"), P("ops", $"{id:N}.jsonl"), P("libraries", $"{id:N}.json"), P("approved", $"{id:N}.json"), P("comments", $"{id:N}.json") }) if (File.Exists(f)) File.Delete(f);
        if (Directory.Exists(P("approved", "history")))
            foreach (var h in Directory.EnumerateFiles(P("approved", "history"), $"{id:N}-*.json")) File.Delete(h);
        foreach (var r in Directory.EnumerateFiles(P("reviews"), "*.json"))
            if (JsonSerializer.Deserialize<Review>(await File.ReadAllTextAsync(r, ct), Document.Json) is { } rv && rv.FileId == id) File.Delete(r);
        foreach (var meta in Directory.EnumerateFiles(P("assets"), "*.json"))
            if (JsonSerializer.Deserialize<Asset>(await File.ReadAllTextAsync(meta, ct), Document.Json) is { } a && a.FileId == id)
            {
                File.Delete(meta);
                File.Delete(Path.ChangeExtension(meta, ".bin"));
            }
    }, ct);

    public Task<(long Version, string Json)?> GetSnapshotAsync(Guid fileId, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var f = P("docs", $"{fileId:N}.json");
        if (!File.Exists(f)) return ((long, string)?)null;
        var json = await File.ReadAllTextAsync(f, ct);
        return (JsonDocument.Parse(json).RootElement.GetProperty("version").GetInt64(), json);
    }, ct);

    public Task SaveSnapshotAsync(Guid fileId, long version, string json, CancellationToken ct = default) => LockedAsync(async () =>
    {
        await WriteAsync(P("docs", $"{fileId:N}.json"), json, ct);
        var log = P("ops", $"{fileId:N}.jsonl");
        if (File.Exists(log))
        {
            var keep = (await File.ReadAllLinesAsync(log, ct)).Where(l => l.Length > 0 && VersionOf(l) > version).ToList();
            await WriteAsync(log, string.Join("\n", keep) + (keep.Count > 0 ? "\n" : ""), ct);
        }
    }, ct);

    private static long VersionOf(string line) => JsonDocument.Parse(line).RootElement.GetProperty("v").GetInt64();

    public Task AppendOpsAsync(Guid fileId, long version, string json, CancellationToken ct = default) => LockedAsync(() =>
        File.AppendAllTextAsync(P("ops", $"{fileId:N}.jsonl"), $"{{\"v\":{version},\"ops\":{json}}}\n", ct), ct);

    public Task<IReadOnlyList<(long Version, string Json)>> GetOpsAsync(Guid fileId, long afterVersion, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var log = P("ops", $"{fileId:N}.jsonl");
        if (!File.Exists(log)) return (IReadOnlyList<(long, string)>)[];
        return (await File.ReadAllLinesAsync(log, ct)).Where(l => l.Length > 0).Select(l =>
        {
            var e = JsonDocument.Parse(l).RootElement;
            return (e.GetProperty("v").GetInt64(), e.GetProperty("ops").GetRawText());
        }).Where(x => x.Item1 > afterVersion).OrderBy(x => x.Item1).ToList();
    }, ct);

    public Task SaveAssetAsync(Asset asset, CancellationToken ct = default) => LockedAsync(async () =>
    {
        await File.WriteAllBytesAsync(P("assets", $"{asset.Id:N}.bin"), asset.Data, ct);
        var meta = new Asset { Id = asset.Id, FileId = asset.FileId, ContentType = asset.ContentType, Width = asset.Width, Height = asset.Height, CreatedUtc = asset.CreatedUtc };
        await WriteAsync(P("assets", $"{asset.Id:N}.json"), JsonSerializer.Serialize(meta, Document.Json), ct);
    }, ct);

    public Task<Asset?> GetAssetAsync(Guid id, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var meta = P("assets", $"{id:N}.json");
        if (!File.Exists(meta)) return null;
        var a = JsonSerializer.Deserialize<Asset>(await File.ReadAllTextAsync(meta, ct), Document.Json)!;
        a.Data = await File.ReadAllBytesAsync(P("assets", $"{id:N}.bin"), ct);
        return a;
    }, ct);

    public Task<IReadOnlyList<AccessToken>> ListTokensAsync(CancellationToken ct = default) =>
        LockedAsync(async () => (IReadOnlyList<AccessToken>)await ReadListAsync<AccessToken>("tokens.json", ct), ct);

    public Task SaveTokenAsync(AccessToken token, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = await ReadListAsync<AccessToken>("tokens.json", ct);
        list.RemoveAll(t => t.Id == token.Id);
        list.Add(token);
        await WriteAsync(P("tokens.json"), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);

    public Task DeleteTokenAsync(Guid id, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = await ReadListAsync<AccessToken>("tokens.json", ct);
        list.RemoveAll(t => t.Id == id);
        await WriteAsync(P("tokens.json"), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);

    public Task<PublishedLibrary?> GetLibraryAsync(Guid fileId, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var f = P("libraries", $"{fileId:N}.json");
        return File.Exists(f) ? JsonSerializer.Deserialize<PublishedLibrary>(await File.ReadAllTextAsync(f, ct), Document.Json) : null;
    }, ct);

    public Task SaveLibraryAsync(PublishedLibrary library, CancellationToken ct = default) => LockedAsync(() =>
    {
        Directory.CreateDirectory(P("libraries"));
        return WriteAsync(P("libraries", $"{library.FileId:N}.json"), JsonSerializer.Serialize(library, Document.Json), ct);
    }, ct);

    public Task<IReadOnlyList<Site>> ListSitesAsync(CancellationToken ct = default) =>
        LockedAsync(async () => (IReadOnlyList<Site>)(await ReadListAsync<Site>("sites.json", ct)).OrderBy(x => x.Name).ToList(), ct);

    public Task SaveSiteAsync(Site site, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = await ReadListAsync<Site>("sites.json", ct);
        list.RemoveAll(x => x.Key == site.Key);
        list.Add(site);
        await WriteAsync(P("sites.json"), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);

    public Task DeleteSiteAsync(string key, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = await ReadListAsync<Site>("sites.json", ct);
        list.RemoveAll(x => x.Key == key);
        await WriteAsync(P("sites.json"), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);

    // Comments: one file per file, holding its threads.
    private string CommentsPath(Guid fileId) => P("comments", $"{fileId:N}.json");
    public Task<IReadOnlyList<CommentThread>> ListCommentsAsync(Guid fileId, CancellationToken ct = default) =>
        LockedAsync(async () => (IReadOnlyList<CommentThread>)await ReadListAsync<CommentThread>(Path.Combine("comments", $"{fileId:N}.json"), ct), ct);
    public Task<CommentThread?> GetCommentAsync(Guid fileId, Guid id, CancellationToken ct = default) =>
        LockedAsync(async () => (await ReadListAsync<CommentThread>(Path.Combine("comments", $"{fileId:N}.json"), ct)).FirstOrDefault(t => t.Id == id), ct);
    public Task SaveCommentAsync(CommentThread thread, CancellationToken ct = default) => LockedAsync(async () =>
    {
        Directory.CreateDirectory(P("comments"));
        var list = await ReadListAsync<CommentThread>(Path.Combine("comments", $"{thread.FileId:N}.json"), ct);
        list.RemoveAll(t => t.Id == thread.Id);
        list.Add(thread);
        await WriteAsync(CommentsPath(thread.FileId), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);
    public Task DeleteCommentAsync(Guid fileId, Guid id, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = await ReadListAsync<CommentThread>(Path.Combine("comments", $"{fileId:N}.json"), ct);
        list.RemoveAll(t => t.Id == id);
        await WriteAsync(CommentsPath(fileId), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);

    public Task<IReadOnlyList<BrandFont>> ListFontsAsync(CancellationToken ct = default) =>
        LockedAsync(async () => (IReadOnlyList<BrandFont>)(await ReadListAsync<BrandFont>("fonts.json", ct)).OrderBy(x => x.Family, StringComparer.CurrentCultureIgnoreCase).ThenBy(x => x.Weight).ThenBy(x => x.Style).ToList(), ct);

    public Task<BrandFont?> GetFontAsync(Guid id, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var f = (await ReadListAsync<BrandFont>("fonts.json", ct)).FirstOrDefault(x => x.Id == id);
        if (f is null || !File.Exists(P("fonts", $"{id:N}.bin"))) return null;
        f.Data = await File.ReadAllBytesAsync(P("fonts", $"{id:N}.bin"), ct);
        return f;
    }, ct);

    public Task SaveFontAsync(BrandFont font, CancellationToken ct = default) => LockedAsync(async () =>
    {
        Directory.CreateDirectory(P("fonts"));
        if (font.Data.Length > 0) await File.WriteAllBytesAsync(P("fonts", $"{font.Id:N}.bin"), font.Data, ct);
        var list = await ReadListAsync<BrandFont>("fonts.json", ct);
        list.RemoveAll(x => x.Id == font.Id);
        list.Add(font);
        await WriteAsync(P("fonts.json"), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);

    public Task DeleteFontAsync(Guid id, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = await ReadListAsync<BrandFont>("fonts.json", ct);
        list.RemoveAll(x => x.Id == id);
        await WriteAsync(P("fonts.json"), JsonSerializer.Serialize(list, Document.Json), ct);
        File.Delete(P("fonts", $"{id:N}.bin"));
    }, ct);

    public Task<IReadOnlyList<Project>> ListProjectsAsync(CancellationToken ct = default) =>
        LockedAsync(async () => (IReadOnlyList<Project>)(await ReadListAsync<Project>("projects.json", ct)).OrderBy(x => x.Name, StringComparer.CurrentCultureIgnoreCase).ToList(), ct);

    public Task SaveProjectAsync(Project project, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = await ReadListAsync<Project>("projects.json", ct);
        list.RemoveAll(x => x.Id == project.Id);
        list.Add(project);
        await WriteAsync(P("projects.json"), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);

    public Task DeleteProjectAsync(Guid id, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var files = await ReadListAsync<DesignFile>("files.json", ct);
        foreach (var f in files.Where(f => f.ProjectId == id)) f.ProjectId = null;
        await WriteAsync(P("files.json"), JsonSerializer.Serialize(files, Document.Json), ct);
        var list = await ReadListAsync<Project>("projects.json", ct);
        list.RemoveAll(x => x.Id == id);
        await WriteAsync(P("projects.json"), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);

    public Task<ApprovedVersion?> GetApprovedAsync(Guid fileId, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var f = P("approved", $"{fileId:N}.json");
        return File.Exists(f) ? JsonSerializer.Deserialize<ApprovedVersion>(await File.ReadAllTextAsync(f, ct), Document.Json) : null;
    }, ct);

    public Task SaveApprovedAsync(ApprovedVersion approved, CancellationToken ct = default) => LockedAsync(async () =>
    {
        Directory.CreateDirectory(P("approved", "history"));
        // The version being replaced joins the history too (it may date from before history was kept).
        var latest = P("approved", $"{approved.FileId:N}.json");
        if (File.Exists(latest) && JsonSerializer.Deserialize<ApprovedVersion>(await File.ReadAllTextAsync(latest, ct), Document.Json) is { } old
            && old.Number != approved.Number && !File.Exists(P("approved", "history", $"{old.FileId:N}-{old.Number}.json")))
            File.Copy(latest, P("approved", "history", $"{old.FileId:N}-{old.Number}.json"));
        var json = JsonSerializer.Serialize(approved, Document.Json);
        await WriteAsync(P("approved", "history", $"{approved.FileId:N}-{approved.Number}.json"), json, ct);
        await WriteAsync(P("approved", $"{approved.FileId:N}.json"), json, ct);
    }, ct);

    public Task<IReadOnlyList<ApprovedVersion>> ListApprovedAsync(Guid fileId, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = new List<ApprovedVersion>();
        if (Directory.Exists(P("approved", "history")))
            foreach (var f in Directory.EnumerateFiles(P("approved", "history"), $"{fileId:N}-*.json"))
                if (JsonSerializer.Deserialize<ApprovedVersion>(await File.ReadAllTextAsync(f, ct), Document.Json) is { } a) list.Add(a.Meta());
        // Versions approved before history was kept: the latest one is still known.
        var latest = P("approved", $"{fileId:N}.json");
        if (File.Exists(latest) && JsonSerializer.Deserialize<ApprovedVersion>(await File.ReadAllTextAsync(latest, ct), Document.Json) is { } l && list.All(x => x.Number != l.Number)) list.Add(l.Meta());
        return (IReadOnlyList<ApprovedVersion>)list.OrderByDescending(a => a.Number).ToList();
    }, ct);

    public Task<ApprovedVersion?> GetApprovedAsync(Guid fileId, int number, CancellationToken ct = default) => LockedAsync(async () =>
    {
        foreach (var f in new[] { P("approved", "history", $"{fileId:N}-{number}.json"), P("approved", $"{fileId:N}.json") })
            if (File.Exists(f) && JsonSerializer.Deserialize<ApprovedVersion>(await File.ReadAllTextAsync(f, ct), Document.Json) is { } a && a.Number == number) return a;
        return null;
    }, ct);

    public Task<IReadOnlyList<Notification>> ListNotificationsAsync(Guid userId, int take, CancellationToken ct = default) => LockedAsync(async () =>
        (IReadOnlyList<Notification>)(await ReadListAsync<Notification>(Path.Combine("notifications", $"{userId:N}.json"), ct)).OrderByDescending(n => n.CreatedUtc).Take(take).ToList(), ct);

    public Task SaveNotificationsAsync(IReadOnlyList<Notification> notifications, CancellationToken ct = default) => LockedAsync(async () =>
    {
        Directory.CreateDirectory(P("notifications"));
        foreach (var group in notifications.GroupBy(n => n.UserId))
        {
            var name = Path.Combine("notifications", $"{group.Key:N}.json");
            var list = await ReadListAsync<Notification>(name, ct);
            list.RemoveAll(x => group.Any(n => n.Id == x.Id));
            list.AddRange(group);
            // Each person keeps their latest 300.
            list = list.OrderByDescending(n => n.CreatedUtc).Take(300).ToList();
            await WriteAsync(P(name), JsonSerializer.Serialize(list, Document.Json), ct);
        }
    }, ct);

    public Task MarkNotificationsReadAsync(Guid userId, IReadOnlyCollection<Guid>? ids, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var name = Path.Combine("notifications", $"{userId:N}.json");
        var list = await ReadListAsync<Notification>(name, ct);
        foreach (var n in list.Where(n => n.ReadUtc is null && (ids is null || ids.Contains(n.Id)))) n.ReadUtc = DateTime.UtcNow;
        if (list.Count > 0) await WriteAsync(P(name), JsonSerializer.Serialize(list, Document.Json), ct);
    }, ct);

    public Task<IReadOnlyList<Webhook>> ListWebhooksAsync(CancellationToken ct = default) =>
        LockedAsync(async () => (IReadOnlyList<Webhook>)await ReadListAsync<Webhook>("webhooks.json", ct), ct);

    public Task SaveWebhooksAsync(IReadOnlyList<Webhook> webhooks, CancellationToken ct = default) =>
        LockedAsync(() => WriteAsync(P("webhooks.json"), JsonSerializer.Serialize(webhooks, Document.Json), ct), ct);

    public Task<IReadOnlyList<Review>> ListReviewsAsync(Guid? fileId, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var list = new List<Review>();
        if (!Directory.Exists(P("reviews"))) return (IReadOnlyList<Review>)list;
        foreach (var f in Directory.EnumerateFiles(P("reviews"), "*.json"))
            if (JsonSerializer.Deserialize<Review>(await File.ReadAllTextAsync(f, ct), Document.Json) is { } r && (fileId is null || r.FileId == fileId)) list.Add(r);
        return list.OrderByDescending(r => r.UpdatedUtc).ToList();
    }, ct);

    public Task<Review?> GetReviewAsync(Guid id, CancellationToken ct = default) => LockedAsync(async () =>
    {
        var f = P("reviews", $"{id:N}.json");
        return File.Exists(f) ? JsonSerializer.Deserialize<Review>(await File.ReadAllTextAsync(f, ct), Document.Json) : null;
    }, ct);

    public Task SaveReviewAsync(Review review, CancellationToken ct = default) => LockedAsync(() =>
    {
        Directory.CreateDirectory(P("reviews"));
        return WriteAsync(P("reviews", $"{review.Id:N}.json"), JsonSerializer.Serialize(review, Document.Json), ct);
    }, ct);
}

/// <summary>PBKDF2-SHA256 password hashes ("pbkdf2$iterations$salt$hash").</summary>
public static class Passwords
{
    private const int Iterations = 210_000;

    public static string Hash(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, Iterations, HashAlgorithmName.SHA256, 32);
        return $"pbkdf2${Iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
    }

    public static bool Verify(string password, string stored)
    {
        var parts = stored.Split('$');
        if (parts.Length != 4 || parts[0] != "pbkdf2" || !int.TryParse(parts[1], out var it)) return false;
        var expected = Convert.FromBase64String(parts[3]);
        var actual = Rfc2898DeriveBytes.Pbkdf2(password, Convert.FromBase64String(parts[2]), it, HashAlgorithmName.SHA256, expected.Length);
        return CryptographicOperations.FixedTimeEquals(actual, expected);
    }

    public static void CheckStrength(string password)
    {
        if (password.Length < 10) throw new ArgumentException("Passwords are at least 10 characters.");
    }
}
