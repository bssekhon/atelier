using System.Net;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Atelier.Core;

namespace Atelier.Server;

public sealed record WebsiteImportResult(DesignFile File, int Pages, int Layers, int Images, int Components, int Variables, int Fonts,
    IReadOnlyList<string> PageUrls, IReadOnlyList<string> Warnings);

/// <summary>
/// A new file from a live website: its pages are opened in a headless browser at desktop, tablet and mobile widths, read
/// with website-capture.js, photographed where Atelier can't draw something (SVG, video, canvas, icon fonts) and turned
/// into a draft by <see cref="WebsiteConverter"/>. Nothing is approved by importing. Only public addresses are reached
/// unless Atelier:Website:AllowPrivateAddresses is on.
/// </summary>
public sealed class WebsiteImportService(IAtelierStore store, IWebsiteBrowserFactory browsers, IHttpClientFactory http, IConfiguration config, ILogger<WebsiteImportService> log)
{
    private static readonly SemaphoreSlim Running = new(2, 2);
    private static readonly string[] FileLike = [".pdf", ".zip", ".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".mp4", ".mp3", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".ics", ".xml", ".json", ".txt", ".csv"];
    private const int MaxPictures = 200, MaxShots = 250;
    private long MaxImageBytes => config.GetValue("Atelier:MaxImageMegabytes", 15) * 1024L * 1024;

    public static Uri? Parse(string? input)
    {
        var s = (input ?? "").Trim();
        if (s.Length == 0 || s.Length > 2000) return null;
        if (!s.Contains("://", StringComparison.Ordinal)) s = "https://" + s;
        return Uri.TryCreate(s, UriKind.Absolute, out var u) && u.Scheme is "http" or "https" && u.Host.Length > 0 ? u : null;
    }

    public async Task<WebsiteImportResult> ImportAsync(User user, string? address, int pages, string? name, bool fonts, Guid? projectId, CancellationToken ct = default)
    {
        var o = WebsiteOptions.From(config);
        if (!o.Enabled) throw new ApiException(404, "Importing websites is turned off on this server.");
        if (!Roles.CanEdit(user.Role)) throw new ApiException(403, "Viewers can't import designs.");
        if (!user.CanWorkOn(Parts.Shared)) throw new ApiException(403, "Imports go into the shared design system, which you don't have access to. Ask an admin.");
        if (fonts && user.Role != Roles.Admin) throw new ApiException(403, "Only admins add brand fonts. Import without the site's fonts, or ask an admin.");
        var start = Parse(address) ?? throw new ApiException(400, "Enter the website's address, such as https://www.example.com.");
        if (await AddressGuard.RefuseAsync(start, o.AllowPrivateAddresses, ct) is { } why) throw new ApiException(400, why);
        pages = Math.Clamp(pages, 1, Math.Max(1, o.MaxPages));
        if (!await Running.WaitAsync(TimeSpan.FromSeconds(5), ct)) throw new ApiException(429, "Other website imports are running. Try again in a minute.");
        try
        {
            var warnings = new List<string>();
            var captured = new List<WebsitePage>();
            var shots = new Dictionary<string, byte[]>();
            await using (var browser = await browsers.StartAsync(ct))
            {
                var queue = new List<string> { start.AbsoluteUri };
                var seen = new HashSet<string> { WebsiteConverter.Normal(start.AbsoluteUri) };
                string? host = null;
                for (var i = 0; i < queue.Count && captured.Count < pages; i++)
                {
                    try
                    {
                        var page = await CaptureAsync(browser, queue[i], captured.Count, shots, ct);
                        if (captured.Count > 0 && WebsiteConverter.Normal(page.Url) is var norm && captured.Any(c => WebsiteConverter.Normal(c.Url) == norm)) continue;
                        captured.Add(page);
                        if (host is null)
                        {
                            host = new Uri(page.Url).Host;
                            foreach (var link in Links(page.Captures[""], host))
                                if (seen.Add(WebsiteConverter.Normal(link))) queue.Add(link);
                        }
                    }
                    catch (ApiException e) when (captured.Count > 0) { warnings.Add($"{queue[i]} was left out: {e.Message}"); }
                    catch (CdpException e) when (captured.Count > 0) { warnings.Add($"{queue[i]} was left out: {e.Message}"); }
                }
                if (pages > 1 && captured.Count < pages && queue.Count <= captured.Count)
                    warnings.Add($"Only {captured.Count} page(s) were found by following the site's own links.");
            }
            if (captured.Count == 0) throw new ApiException(502, "The page couldn't be read.");
            if (captured.Any(p => p.Captures.Values.Any(c => c["truncated"]?.GetValue<bool>() == true)))
                warnings.Add("Some pages are very long or have a great many elements: the import stops 20,000 pixels down or at 3,000 elements.");

            WebsiteConversion conv;
            try { conv = new WebsiteConverter().Convert(captured); }
            catch (Exception e) when (e is not (ApiException or OperationCanceledException))
            {
                // A fault in turning the pages into a design, not in the site: say so plainly; the details go to the log.
                log.LogError(e, "Website import of {Url} failed while converting the pages.", captured[0].Url);
                throw new ApiException(500, "The pages were read, but Atelier couldn't turn them into a design. The details are in the server's log; please report them.");
            }
            var file = new DesignFile { Name = "Importing a website…", CreatedBy = user.Id, UpdatedBy = user.FullName, ProjectId = projectId };
            await store.SaveFileAsync(file);
            try
            {
                var images = await PicturesAsync(conv, shots, file.Id, o, warnings, ct);
                var fontCount = fonts ? await FontsAsync(conv.Fonts, user, o, warnings, ct) : 0;
                if (!fonts && conv.Fonts.Count > 0)
                    warnings.Add($"The site serves its own fonts ({string.Join(", ", conv.Fonts.Select(f => f.Family).Distinct().Take(6))}). An admin can add them as brand fonts if the licence allows it.");
                file.Name = string.IsNullOrWhiteSpace(name) ? SiteName(captured[0]) : name.Trim()[..Math.Min(200, name.Trim().Length)];
                var source = new JsonObject
                {
                    ["url"] = captured[0].Url, ["pages"] = new JsonArray(captured.Select(p => (JsonNode)p.Url).ToArray()),
                    ["importedUtc"] = DateTime.UtcNow.ToString("O"), ["importedBy"] = user.FullName,
                };
                var doc = new Document();
                doc.Nodes[Document.RootId] = new JsonObject { ["id"] = Document.RootId, ["type"] = NodeTypes.Root, ["name"] = file.Name, ["website"] = source.DeepClone() };
                foreach (var batch in conv.Nodes.Chunk(Document.MaxOpsPerBatch))
                    doc.Apply(new JsonArray(batch.Select(n => (JsonNode)new JsonObject { ["op"] = "create", ["node"] = n.DeepClone() }).ToArray()));
                doc.Version = 0;
                await store.SaveFileAsync(file);
                await store.SaveSnapshotAsync(file.Id, 0, doc.ToJson());
                var empty = new Document();
                empty.Nodes[Document.RootId] = new JsonObject { ["id"] = Document.RootId, ["type"] = NodeTypes.Root, ["name"] = file.Name, ["website"] = source };
                await store.SaveApprovedAsync(new ApprovedVersion { FileId = file.Id, Number = 0, ApprovedBy = LibraryService.Display(user), Json = empty.ToJson() });
                log.LogInformation("Website import by {User}: {Url} → file {File}, {Pages} pages, {Nodes} nodes.", user.UserName, captured[0].Url, file.Id, captured.Count, conv.Nodes.Count);
                return new WebsiteImportResult(file, captured.Count, conv.Layers, images, conv.Components, conv.Variables, fontCount,
                    captured.Select(p => p.Url).ToList(), [.. warnings, .. conv.Warnings]);
            }
            catch
            {
                await store.DeleteFileAsync(file.Id);
                throw;
            }
        }
        finally { Running.Release(); }
    }

    private static string SiteName(WebsitePage first)
    {
        var title = first.Title.Trim();
        var parts = System.Text.RegularExpressions.Regex.Split(title, @"\s+[|–—·-]\s+");
        var site = parts.Length > 1 ? parts[^1].Trim() : title;
        return site.Length > 0 ? site[..Math.Min(200, site.Length)] : new Uri(first.Url).Host;
    }

    private static async Task<WebsitePage> CaptureAsync(IWebsiteBrowser browser, string url, int index, Dictionary<string, byte[]> shots, CancellationToken ct)
    {
        var page = new WebsitePage();
        page.Url = await browser.OpenAsync(url, WebsiteConverter.DesktopWidth, ct);
        var earlier = new List<JsonObject>();
        foreach (var bp in WebsiteConverter.Widths)
        {
            if (bp.Length > 0) await browser.ResizeAsync(WebsiteConverter.Breakpoints.First(b => b.Id == bp).Width, ct);
            var cap = await browser.CaptureAsync(ct);
            page.Captures[bp] = cap;
            if (bp.Length == 0) page.Title = cap["title"]?.ToString() ?? "";
            foreach (var s in WebsiteConverter.ShotsToTake(cap, earlier))
            {
                if (shots.Count >= MaxShots) break;
                double N(string k) => s[k]?.GetValue<double>() ?? 0;
                if (await browser.ShotAsync(N("x"), N("y"), N("w"), N("h"), ct) is { } png)
                    shots[WebsiteConverter.ShotKey(index, bp, s["p"]!.ToString())] = png;
            }
            earlier.Add(cap);
        }
        return page;
    }

    /// <summary>The site's own pages the first page links to: navigation first, then the rest, without files and repeats.</summary>
    private static IEnumerable<string> Links(JsonObject capture, string host)
    {
        var links = (capture["links"] as JsonArray ?? []).OfType<JsonObject>()
            .Select(l => (Href: l["href"]?.ToString() ?? "", Nav: l["nav"]?.GetValue<bool>() == true))
            .Where(l => Uri.TryCreate(l.Href, UriKind.Absolute, out var u) && u.Scheme is "http" or "https"
                && (u.Host.Equals(host, StringComparison.OrdinalIgnoreCase) || u.Host.Equals("www." + host, StringComparison.OrdinalIgnoreCase) || ("www." + u.Host).Equals(host, StringComparison.OrdinalIgnoreCase))
                && !FileLike.Any(ext => u.AbsolutePath.EndsWith(ext, StringComparison.OrdinalIgnoreCase))
                && !u.AbsolutePath.Contains("/login", StringComparison.OrdinalIgnoreCase) && !u.AbsolutePath.Contains("/logout", StringComparison.OrdinalIgnoreCase))
            .Select(l => (Href: new UriBuilder(l.Href) { Fragment = "" }.Uri.AbsoluteUri, l.Nav))
            .ToList();
        return links.Where(l => l.Nav).Concat(links.Where(l => !l.Nav)).Select(l => l.Href);
    }

    // ------------------------------------------------------------------------------------------------ pictures and fonts
    private async Task<int> PicturesAsync(WebsiteConversion conv, Dictionary<string, byte[]> shots, Guid fileId, WebsiteOptions o, List<string> warnings, CancellationToken ct)
    {
        var byId = conv.Nodes.ToDictionary(n => n["id"]!.ToString());
        var byHash = new Dictionary<string, string>();
        var byUrl = new Dictionary<string, string?>();
        var saved = 0; var failed = 0; var skipped = 0;

        async Task<string?> SaveAsync(byte[] data)
        {
            var hash = Convert.ToHexString(SHA256.HashData(data));
            if (byHash.TryGetValue(hash, out var known)) return known;
            if (Images.Inspect(data) is not { } info) return null;
            var asset = new Asset { FileId = fileId, ContentType = info.Type, Data = data, Width = info.Width, Height = info.Height };
            await store.SaveAssetAsync(asset);
            saved++;
            return byHash[hash] = asset.Id.ToString();
        }
        async Task<string?> FromUrlAsync(string url)
        {
            if (byUrl.TryGetValue(url, out var known)) return known;
            if (byUrl.Count >= MaxPictures) { skipped++; return null; }
            string? id = null;
            try { if (await DownloadAsync(url, o, ct) is { } data) id = await SaveAsync(data); }
            catch (Exception e) when (e is HttpRequestException or ApiException or TaskCanceledException or FormatException) { }
            if (id is null) failed++;
            return byUrl[url] = id;
        }
        async Task<string?> FromShotAsync(string key) => shots.TryGetValue(key, out var png) ? await SaveAsync(png) : null;

        foreach (var (nodeId, url) in conv.Images) if (await FromUrlAsync(url) is { } a) byId[nodeId]["assetId"] = a;
        foreach (var (nodeId, key) in conv.Shots)
        {
            if (await FromShotAsync(key) is { } a) byId[nodeId]["assetId"] = a;
            else failed++;
        }
        foreach (var (inst, path, src, shot) in conv.PictureOverrides)
        {
            var a = shot ? await FromShotAsync(src) : await FromUrlAsync(src);
            var layer = path.Split('/')[^1];
            if (a is null || byId.TryGetValue(layer, out var l) && l["assetId"]?.ToString() == a) continue;
            var ov = byId[inst]["overrides"] as JsonObject ?? (JsonObject)(byId[inst]["overrides"] = new JsonObject());
            ((ov[path] ??= new JsonObject()) as JsonObject)!["assetId"] = a;
        }
        if (failed > 0) warnings.Add($"{failed} picture(s) couldn't be fetched (blocked, missing or in a format Atelier doesn't show, such as SVG files or AVIF); their layers are empty images.");
        if (skipped > 0) warnings.Add($"Only the first {MaxPictures} different pictures were fetched.");
        return saved;
    }

    /// <summary>Downloads a picture or font. Each address (and each redirect) must pass the address guard.</summary>
    private async Task<byte[]?> DownloadAsync(string url, WebsiteOptions o, CancellationToken ct)
    {
        if (url.StartsWith("data:", StringComparison.Ordinal))
        {
            var comma = url.IndexOf(',');
            if (comma < 0 || !url[..comma].EndsWith(";base64", StringComparison.Ordinal)) return null;
            var data = Convert.FromBase64String(url[(comma + 1)..]);
            return data.Length <= MaxImageBytes ? data : null;
        }
        var client = http.CreateClient("website");
        var current = new Uri(url);
        for (var hop = 0; hop < 4; hop++)
        {
            if (await AddressGuard.RefuseAsync(current, o.AllowPrivateAddresses, ct) is not null) return null;
            using var res = await client.GetAsync(current, HttpCompletionOption.ResponseHeadersRead, ct);
            if ((int)res.StatusCode is >= 300 and < 400 && res.Headers.Location is { } loc) { current = new Uri(current, loc); continue; }
            if (!res.IsSuccessStatusCode) return null;
            if (res.Content.Headers.ContentLength > MaxImageBytes) return null;
            await using var s = await res.Content.ReadAsStreamAsync(ct);
            using var ms = new MemoryStream();
            var buffer = new byte[81920];
            int n;
            while ((n = await s.ReadAsync(buffer, ct)) > 0)
            {
                ms.Write(buffer, 0, n);
                if (ms.Length > MaxImageBytes) return null;
            }
            return ms.ToArray();
        }
        return null;
    }

    private async Task<int> FontsAsync(IReadOnlyList<WebFont> fonts, User user, WebsiteOptions o, List<string> warnings, CancellationToken ct)
    {
        var added = 0; var failed = new List<string>();
        var existing = await store.ListFontsAsync(ct);
        foreach (var f in fonts.Take(24))
        {
            var family = BrandFont.CleanFamily(f.Family);
            var weight = Math.Clamp((int)Math.Round(f.Weight / 100.0) * 100, 100, 900);
            if (family is null) { failed.Add(f.Family); continue; }
            if (existing.Any(e => e.Family.Equals(family, StringComparison.OrdinalIgnoreCase) && e.Weight == weight && e.Style == f.Style)) continue;
            byte[]? data = null;
            try { data = await DownloadAsync(f.Url, o, ct); }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException or FormatException) { }
            if (data is null || data.Length > 10 * 1024 * 1024 || BrandFont.Sniff(data) is not { } format) { failed.Add(f.Family); continue; }
            await store.SaveFontAsync(new BrandFont { Family = family, Weight = weight, Style = f.Style, Format = format, Bytes = data.Length, Data = data, UploadedBy = LibraryService.Display(user) }, ct);
            added++;
        }
        if (failed.Count > 0) warnings.Add($"These fonts couldn't be added: {string.Join(", ", failed.Distinct().Take(8))}.");
        return added;
    }
}
