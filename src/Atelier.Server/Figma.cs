using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Atelier.Core;

namespace Atelier.Server;

/// <summary>What Atelier reads from Figma (one person's token, for one import or update).</summary>
public interface IFigmaApi
{
    Task<JsonObject> FileAsync(string key, CancellationToken ct);
    /// <summary>The file's variables, or null when Figma won't share them (they need an Enterprise seat and the scope).</summary>
    Task<JsonObject?> VariablesAsync(string key, CancellationToken ct);
    /// <summary>Image fills: imageRef → a download URL.</summary>
    Task<Dictionary<string, string>> ImageFillsAsync(string key, CancellationToken ct);
    /// <summary>Layers rendered as PNG: node id → a download URL (null when Figma couldn't render it).</summary>
    Task<Dictionary<string, string?>> RenderAsync(string key, IReadOnlyList<string> ids, CancellationToken ct);
    Task<byte[]> DownloadAsync(string url, long maxBytes, CancellationToken ct);
}

public interface IFigmaApiFactory { IFigmaApi Create(string token); }

public sealed class FigmaApiFactory(IHttpClientFactory http, IConfiguration config) : IFigmaApiFactory
{
    /// <summary>Atelier:Figma:ApiUrl changes where Figma is (only for testing against a stand-in).</summary>
    public IFigmaApi Create(string token) => new FigmaApi(http.CreateClient("figma"), token, config["Atelier:Figma:ApiUrl"] ?? "https://api.figma.com");
}

/// <summary>Figma's REST API (https://api.figma.com) with a personal access token. The token is never stored or logged.</summary>
public sealed class FigmaApi(HttpClient http, string token, string baseUrl = "https://api.figma.com") : IFigmaApi
{
    private async Task<JsonObject> GetAsync(string path, CancellationToken ct, bool optional = false)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, baseUrl.TrimEnd('/') + path);
        req.Headers.Add("X-Figma-Token", token);
        using var res = await http.SendAsync(req, ct);
        if (optional && res.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.BadRequest or HttpStatusCode.NotFound) return new JsonObject { ["unavailable"] = true };
        if (!res.IsSuccessStatusCode)
            throw new ApiException(502, res.StatusCode switch
            {
                HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized => "Figma refused the token: check it's still valid and can read this file (scope file_content:read).",
                HttpStatusCode.NotFound => "Figma has no file at that link, or the token's account can't open it.",
                (HttpStatusCode)429 => "Figma is limiting requests for now. Try again in a minute.",
                _ => $"Figma answered {(int)res.StatusCode}. Try again later.",
            });
        return JsonNode.Parse(await res.Content.ReadAsStreamAsync(ct)) as JsonObject ?? throw new ApiException(502, "Figma sent something that isn't JSON.");
    }

    // geometry=paths: vector layers come with their outlines, so they become editable vectors rather than pictures.
    public Task<JsonObject> FileAsync(string key, CancellationToken ct) => GetAsync($"/v1/files/{key}?geometry=paths", ct);

    public async Task<JsonObject?> VariablesAsync(string key, CancellationToken ct)
    {
        var r = await GetAsync($"/v1/files/{key}/variables/local", ct, optional: true);
        return r["unavailable"] is null ? r : null;
    }

    public async Task<Dictionary<string, string>> ImageFillsAsync(string key, CancellationToken ct)
    {
        var r = await GetAsync($"/v1/files/{key}/images", ct);
        return ((r["meta"]?["images"] as JsonObject) ?? []).Where(kv => kv.Value is JsonValue).ToDictionary(kv => kv.Key, kv => kv.Value!.ToString());
    }

    public async Task<Dictionary<string, string?>> RenderAsync(string key, IReadOnlyList<string> ids, CancellationToken ct)
    {
        var r = await GetAsync($"/v1/images/{key}?ids={Uri.EscapeDataString(string.Join(',', ids))}&format=png&scale=2", ct);
        return ((r["images"] as JsonObject) ?? []).ToDictionary(kv => kv.Key, kv => kv.Value is JsonValue ? kv.Value.ToString() : null);
    }

    public async Task<byte[]> DownloadAsync(string url, long maxBytes, CancellationToken ct)
    {
        // Pictures come from Figma's own https storage (a stand-in Figma on http may serve its own).
        if (!Uri.TryCreate(url, UriKind.Absolute, out var u) || u.Scheme != Uri.UriSchemeHttps && !url.StartsWith(baseUrl.TrimEnd('/') + "/", StringComparison.Ordinal))
            throw new ApiException(502, "Figma sent an image address that isn't https.");
        using var res = await http.GetAsync(u, HttpCompletionOption.ResponseHeadersRead, ct);
        res.EnsureSuccessStatusCode();
        if (res.Content.Headers.ContentLength > maxBytes) throw new ApiException(413, "An image from Figma is too big.");
        await using var s = await res.Content.ReadAsStreamAsync(ct);
        using var ms = new MemoryStream();
        var buffer = new byte[81920];
        int n;
        while ((n = await s.ReadAsync(buffer, ct)) > 0)
        {
            ms.Write(buffer, 0, n);
            if (ms.Length > maxBytes) throw new ApiException(413, "An image from Figma is too big.");
        }
        return ms.ToArray();
    }
}

public sealed record FigmaImportResult(DesignFile File, int Layers, int Images, int Variables, IReadOnlyList<string> Warnings);
public sealed record FigmaUpdateResult(int Created, int Updated, int Moved, int Deleted, int OwnRemoved, int Images, string FigmaVersion, IReadOnlyList<string> Warnings);

/// <summary>
/// Figma files into Atelier: an import makes a new file whose draft holds the Figma design (nothing is approved by it), and
/// remembers where it came from (the root's "figma": file key, link, version, and the pictures already fetched). "Update from
/// Figma" makes the draft's Figma layers match the Figma file again, as ordinary edits everyone sees live.
/// </summary>
public sealed class FigmaImportService(IAtelierStore store, RoomManager rooms, IFigmaApiFactory factory, IConfiguration config, ILogger<FigmaImportService> log)
{
    private long MaxImageBytes => config.GetValue("Atelier:MaxImageMegabytes", 15) * 1024L * 1024;

    private static void Demand(User user)
    {
        if (!Roles.CanEdit(user.Role)) throw new ApiException(403, "Viewers can't import designs.");
        if (!user.CanWorkOn(Parts.Shared)) throw new ApiException(403, "Imports go into the shared design system, which you don't have access to. Ask an admin.");
    }

    public async Task<FigmaImportResult> ImportAsync(User user, string? link, string? token, string? name, CancellationToken ct = default, JsonObject? variablesFile = null, Guid? projectId = null)
    {
        Demand(user);
        var key = FigmaLinks.KeyOf(link) ?? throw new ApiException(400, "Paste the Figma file's link (figma.com/design/…).");
        CheckVariablesFile(variablesFile, key);
        if (string.IsNullOrWhiteSpace(token)) throw new ApiException(400, "A Figma personal access token is needed to read the file.");
        var api = factory.Create(token.Trim());
        var file = new DesignFile { Name = "Importing from Figma…", CreatedBy = user.Id, UpdatedBy = user.FullName, ProjectId = projectId };
        await store.SaveFileAsync(file);
        try
        {
            var (conv, assets, images) = await BuildAsync(api, key, file.Id, new JsonObject(), variablesFile, null, ct);
            file.Name = string.IsNullOrWhiteSpace(name) ? conv.Name : name.Trim()[..Math.Min(200, name.Trim().Length)];
            var doc = new Document();
            doc.Nodes[Document.RootId] = new JsonObject { ["id"] = Document.RootId, ["type"] = NodeTypes.Root, ["name"] = file.Name, ["figma"] = Source(key, conv, user, assets) };
            foreach (var batch in conv.Nodes.Chunk(Document.MaxOpsPerBatch))
                doc.Apply(new JsonArray(batch.Select(n => (JsonNode)new JsonObject { ["op"] = "create", ["node"] = n.DeepClone() }).ToArray()));
            doc.Version = 0;
            await store.SaveFileAsync(file);
            await store.SaveSnapshotAsync(file.Id, 0, doc.ToJson());
            // Nothing is approved by importing: the approved version is an empty file, and the import is a draft to review.
            var empty = new Document();
            empty.Nodes[Document.RootId] = new JsonObject { ["id"] = Document.RootId, ["type"] = NodeTypes.Root, ["name"] = file.Name, ["figma"] = Source(key, conv, user, new JsonObject()) };
            await store.SaveApprovedAsync(new ApprovedVersion { FileId = file.Id, Number = 0, ApprovedBy = LibraryService.Display(user), Json = empty.ToJson() });
            log.LogInformation("Figma import by {User}: {Key} → file {File}, {Nodes} nodes.", user.UserName, key, file.Id, conv.Nodes.Count);
            return new FigmaImportResult(file, conv.Nodes.Count(n => n["type"]?.ToString() is not ("collection" or "variable")), images,
                conv.Nodes.Count(n => n["type"]?.ToString() == "variable"), conv.Warnings);
        }
        catch
        {
            await store.DeleteFileAsync(file.Id);
            throw;
        }
    }

    public async Task<FigmaUpdateResult> UpdateAsync(User user, Guid fileId, string? token, CancellationToken ct = default, JsonObject? variablesFile = null)
    {
        Demand(user);
        _ = await store.GetFileAsync(fileId) ?? throw new ApiException(404, "There's no such file.");
        if (string.IsNullOrWhiteSpace(token)) throw new ApiException(400, "A Figma personal access token is needed to read the file.");
        var doc = Document.FromJson(await rooms.ReadJsonAsync(fileId, ct));
        var source = doc.Get(Document.RootId)?["figma"] as JsonObject ?? throw new ApiException(400, "This file wasn't imported from Figma.");
        var key = source["fileKey"]?.ToString() ?? throw new ApiException(400, "This file doesn't say which Figma file it came from.");
        CheckVariablesFile(variablesFile, key);
        var kept = doc.Nodes.Values.Where(n => n["figmaId"] != null && n["type"]?.ToString() is "collection" or "variable").ToList();
        var (conv, assets, images) = await BuildAsync(factory.Create(token.Trim()), key, fileId, (source["assets"] as JsonObject)?.DeepClone() as JsonObject ?? [], variablesFile, kept, ct);
        // Pages Atelier made (such as an empty first page) stay; the Figma ones are matched by id.
        var plan = FigmaSync.Plan(doc, conv.Nodes);
        var ops = plan.Ops.Select(o => o!.DeepClone()).ToList();
        ops.Add(new JsonObject { ["op"] = "set", ["id"] = Document.RootId, ["props"] = new JsonObject { ["figma"] = Source(key, conv, user, assets) } });
        var batches = ops.Chunk(1000).Select(b => new JsonArray(b.ToArray())).ToList();
        try { await rooms.ApplyAsServerAsync(fileId, batches, user.FullName, ct); }
        catch (DocumentException e) { throw new ApiException(409, $"The file changed while updating ({e.Message}). Try again."); }
        log.LogInformation("Figma update by {User}: {Key} → file {File}: {Created} new, {Updated} changed, {Deleted} removed.", user.UserName, key, fileId, plan.Created, plan.Updated, plan.Deleted);
        return new FigmaUpdateResult(plan.Created, plan.Updated, plan.Moved, plan.Deleted, plan.OwnRemoved, images, conv.Version, [.. conv.Warnings, .. plan.Warnings]);
    }

    private static JsonObject Source(string key, FigmaConversion conv, User user, JsonObject assets) => new()
    {
        ["fileKey"] = key, ["url"] = FigmaLinks.FileUrl(key), ["name"] = conv.Name, ["version"] = conv.Version, ["lastModified"] = conv.LastModified,
        ["importedUtc"] = DateTime.UtcNow.ToString("O"), ["importedBy"] = user.FullName, ["assets"] = assets,
    };

    /// <summary>
    /// Reads and converts the Figma file, then fetches its pictures into the Atelier file. <paramref name="assets"/> remembers
    /// what was fetched before ("img:imageRef" and "png:sha256" → asset), so updates reuse unchanged pictures.
    /// </summary>
    /// <summary>The format the "Atelier: export variables" plugin saves (figma-plugin/ in the repo), or Figma's own REST answer.</summary>
    public const string VariablesFormat = "atelier-figma-variables";

    /// <summary>A variables file must look like one, and say it's from this Figma file when it says which file it's from.</summary>
    private static void CheckVariablesFile(JsonObject? body, string key)
    {
        if (body is null) return;
        if (body["format"] is JsonNode f && f.ToString() != VariablesFormat)
            throw new ApiException(400, "That isn't a variables file from the Atelier plugin for Figma.");
        if (body["meta"]?["variableCollections"] is not JsonObject || body["meta"]?["variables"] is not JsonObject)
            throw new ApiException(400, "That variables file has no variables in it. Export it again with the Atelier plugin in Figma.");
        if (body["fileKey"]?.ToString() is { Length: > 0 } fk && fk != key)
            throw new ApiException(400, "That variables file was exported from a different Figma file.");
    }

    /// <param name="variablesFile">Variables exported with the plugin; when given, Figma's (Enterprise-only) variables endpoint isn't called.</param>
    /// <param name="kept">On an update: the file's current Figma collections and variables, kept as they are when no variables come.</param>
    private async Task<(FigmaConversion Conv, JsonObject Assets, int Images)> BuildAsync(IFigmaApi api, string key, Guid fileId, JsonObject assets,
        JsonObject? variablesFile, IReadOnlyList<JsonObject>? kept, CancellationToken ct)
    {
        var file = await api.FileAsync(key, ct);
        var variables = variablesFile ?? await api.VariablesAsync(key, ct);
        var conv = new FigmaConverter().Convert(file, variables, kept);
        if (variablesFile?["fileName"]?.ToString() is { Length: > 0 } fn && variablesFile["fileKey"] is null && fn != conv.Name)
            conv.Warnings.Add($"The variables file says it's from \"{fn}\", but this Figma file is \"{conv.Name}\". Check it's the right one.");
        if (variablesFile != null && conv.Nodes.Count(n => n["type"]?.ToString() == "variable") == 0)
            conv.Warnings.Add("The variables file had no colour, number or text variables to bring across.");
        if (variables is null && kept is { Count: > 0 })
            conv.Warnings.Add("No variables came with this update, so the ones already in this file were kept as they are. To update them, export a new variables file with the Atelier plugin in Figma and add it.");
        else if (variables is null)
            conv.Warnings.Add("Figma only shares variables with Enterprise seats, so they were left out. To bring them, run the Atelier plugin in Figma (Export variables) and add its file under Variables file.");
        var byId = conv.Nodes.ToDictionary(n => n["id"]!.ToString());
        var fetched = 0;
        var failed = 0;

        async Task<string?> SaveAsync(string cacheKey, byte[] data)
        {
            if ((Images.Inspect(data) is not { } info)) { failed++; return null; }
            var asset = new Asset { FileId = fileId, ContentType = info.Type, Data = data, Width = info.Width, Height = info.Height };
            await store.SaveAssetAsync(asset);
            assets[cacheKey] = asset.Id.ToString();
            fetched++;
            return asset.Id.ToString();
        }

        // Image fills: the same picture (imageRef) is fetched once, ever.
        var refs = conv.ImageFills.Values.Concat(conv.ImageOverrides.Select(o => o.ImageRef)).Distinct().ToList();
        var refAssets = new Dictionary<string, string>();
        if (refs.Count > 0)
        {
            var urls = refs.Any(r => assets["img:" + r] is null) ? await api.ImageFillsAsync(key, ct) : [];
            foreach (var r in refs)
            {
                if (assets["img:" + r]?.ToString() is { } known) { refAssets[r] = known; continue; }
                if (!urls.TryGetValue(r, out var url)) { failed++; continue; }
                try { if (await SaveAsync("img:" + r, await api.DownloadAsync(url, MaxImageBytes, ct)) is { } id) refAssets[r] = id; }
                catch (Exception e) when (e is HttpRequestException or ApiException) { failed++; }
            }
        }
        foreach (var (nodeId, r) in conv.ImageFills)
            if (refAssets.TryGetValue(r, out var a)) byId[nodeId]["assetId"] = a;
        foreach (var (inst, path, r) in conv.ImageOverrides)
            if (refAssets.TryGetValue(r, out var a) && byId[inst]["overrides"] is JsonObject ov)
                ((ov[path] ??= new JsonObject()) as JsonObject)!["assetId"] = a;
            else if (refAssets.TryGetValue(r, out var a2))
                byId[inst]["overrides"] = new JsonObject { [path] = new JsonObject { ["assetId"] = a2 } };

        // Layers Figma renders: rendered again each time, kept as the same picture when nothing changed.
        foreach (var chunk in conv.Renders.Chunk(50))
        {
            Dictionary<string, string?> urls;
            try { urls = await api.RenderAsync(key, chunk.Select(c => c.Value).ToList(), ct); }
            catch (ApiException) { failed += chunk.Length; continue; }
            foreach (var (nodeId, figmaId) in chunk)
            {
                if (urls.GetValueOrDefault(figmaId) is not { } url) { failed++; continue; }
                try
                {
                    var data = await api.DownloadAsync(url, MaxImageBytes, ct);
                    var hash = "png:" + Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();
                    if ((assets[hash]?.ToString() ?? await SaveAsync(hash, data)) is { } id) byId[nodeId]["assetId"] = id;
                }
                catch (Exception e) when (e is HttpRequestException or ApiException) { failed++; }
            }
        }
        if (conv.Renders.Count > 0) conv.Warnings.Add($"{conv.Renders.Count} layer(s) Atelier can't draw (vectors, rotated or masked layers, gradients) came across as pictures rendered by Figma.");
        if (failed > 0) conv.Warnings.Add($"{failed} picture(s) couldn't be fetched from Figma; their layers are empty images. Updating from Figma tries again.");
        return (conv, assets, fetched);
    }
}
