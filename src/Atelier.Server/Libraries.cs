using System.Text.Json.Nodes;
using Atelier.Core;

namespace Atelier.Server;

public sealed record LibrarySource(Guid Id, string Name, int Components, int ApprovedVersion, string? Project);
public sealed record LinkedLibrary(Guid FileId, string Name, int Version, int? Latest, bool CanSee, int Components);
public sealed record LinkResult(Guid FileId, string Name, int Version, int Created, int Updated, int Removed, int Kept, int Components, int Images, IReadOnlyList<string> Warnings);

/// <summary>Linking another file's approved components into a file, updating them, and taking them out (see <see cref="LinkedLibraries"/>).</summary>
public sealed class LibraryLinkService(IAtelierStore store, RoomManager rooms, ApprovalStore approvals, ILogger<LibraryLinkService> log)
{
    private static void Demand(User user)
    {
        if (!Roles.CanEdit(user.Role)) throw new ApiException(403, "Viewers can't change files.");
        if (!user.CanWorkOn(Parts.Shared)) throw new ApiException(403, "Libraries go into the shared design system, which you don't have access to. Ask an admin.");
    }

    private static int SharedComponents(Document d)
    {
        var shared = d.Nodes.Values.Where(p => Document.TypeOf(p) == NodeTypes.Page && p["site"]?.ToString() is null or "").Select(p => p["id"]!.ToString()).ToHashSet();
        return d.Nodes.Values.Count(n => Document.TypeOf(n) == NodeTypes.Component && Document.ParentOf(n) is { } p && shared.Contains(p));
    }

    /// <summary>Files whose approved version has shared components this person can link (files they see, other than this one).</summary>
    public async Task<IReadOnlyList<LibrarySource>> SourcesAsync(User user, Guid fileId, CancellationToken ct = default)
    {
        var projects = await FileVisibility.ProjectsAsync(store, ct);
        var list = new List<LibrarySource>();
        foreach (var f in (await FileVisibility.VisibleAsync(store, user, ct)).Where(f => f.Id != fileId).OrderBy(f => f.Name, StringComparer.CurrentCultureIgnoreCase))
        {
            if (await store.GetApprovedAsync(f.Id, ct) is not { } a) continue;
            var n = SharedComponents(Document.FromJson(a.Json));
            if (n > 0) list.Add(new LibrarySource(f.Id, f.Name, n, a.Number, f.ProjectId is { } pid && projects.TryGetValue(pid, out var p) ? p.Name : null));
        }
        return list;
    }

    /// <summary>The libraries a file uses, with the version it has and the source's latest approved one (when this person can see the source).</summary>
    public async Task<IReadOnlyList<LinkedLibrary>> ListAsync(User user, Guid fileId, CancellationToken ct = default)
    {
        var doc = Document.FromJson(await rooms.ReadJsonAsync(fileId, ct));
        var list = new List<LinkedLibrary>();
        foreach (var page in LinkedLibraries.Pages(doc))
        {
            var lib = (JsonObject)page[LinkedLibraries.Prop]!;
            if (!Guid.TryParse(lib["fileId"]?.ToString(), out var src)) continue;
            var see = await FileVisibility.CanSeeAsync(store, user, src, ct);
            var latest = see ? (await store.GetApprovedAsync(src, ct))?.Number : null;
            var comps = doc.Nodes.Values.Count(n => Document.TypeOf(n) == NodeTypes.Component && Document.ParentOf(n) == page["id"]!.ToString());
            var name = see && await store.GetFileAsync(src, ct) is { } f ? f.Name : lib["name"]?.ToString() ?? "Library";
            list.Add(new LinkedLibrary(src, name, lib["version"]?.GetValue<int>() ?? 0, latest, see, comps));
        }
        return list;
    }

    /// <summary>Links a library, or updates it to the source's latest approved version (the same thing: the copy is made to match).</summary>
    public async Task<LinkResult> LinkAsync(User user, Guid fileId, Guid sourceId, CancellationToken ct = default)
    {
        Demand(user);
        if (sourceId == fileId) throw new ApiException(400, "A file can't use its own components as a library.");
        if (!await FileVisibility.CanSeeAsync(store, user, sourceId, ct)) throw new ApiException(404, "There's no such file to use as a library.");
        var sourceFile = (await store.GetFileAsync(sourceId, ct))!;
        var approved = await approvals.GetAsync(sourceId);
        var source = Document.FromJson(approved.Json);
        if (SharedComponents(source) == 0) throw new ApiException(400, $"{sourceFile.Name} has no approved shared components yet.");
        if (LinkedLibraries.Pages(source).Any(p => p[LinkedLibraries.Prop]?["fileId"]?.ToString() == fileId.ToString()))
            throw new ApiException(400, $"{sourceFile.Name} already uses this file as a library: two files can't use each other's components.");

        var doc = Document.FromJson(await rooms.ReadJsonAsync(fileId, ct));
        // Pictures: copied into this file once (so they show for everyone who sees this file), then reused.
        var assets = new Dictionary<string, string>();
        if (doc.Get(LinkedLibraries.PageId(sourceId))?[LinkedLibraries.Prop]?["assets"] is JsonObject known)
            foreach (var (k, v) in known) if (v?.ToString() is { } s) assets[k] = s;
        var copied = 0;
        foreach (var aid in LinkedLibraries.AssetsUsed(source).Where(a => !assets.ContainsKey(a)))
        {
            if (!Guid.TryParse(aid, out var g) || await store.GetAssetAsync(g, ct) is not { } a || a.FileId != sourceId) continue;
            var copy = new Asset { FileId = fileId, ContentType = a.ContentType, Data = a.Data, Width = a.Width, Height = a.Height };
            await store.SaveAssetAsync(copy, ct);
            assets[aid] = copy.Id.ToString();
            copied++;
        }
        var plan = LinkedLibraries.Build(doc, source, sourceId, sourceFile.Name, approved.Number, assets);
        var batches = plan.Ops.Select(o => o!.DeepClone()).Chunk(1000).Select(b => new JsonArray(b.ToArray())).ToList();
        try { if (batches.Count > 0) await rooms.ApplyAsServerAsync(fileId, batches, user.FullName, ct); }
        catch (DocumentException e) { throw new ApiException(409, $"The file changed while updating ({e.Message}). Try again."); }
        log.LogInformation("Library {Source} v{Version} linked into {File} by {User}: {Created} new, {Updated} changed, {Removed} removed.", sourceId, approved.Number, fileId, user.UserName, plan.Created, plan.Updated, plan.Removed);
        return new LinkResult(sourceId, sourceFile.Name, approved.Number, plan.Created, plan.Updated, plan.Removed, plan.Kept, plan.Components, copied, plan.Warnings);
    }

    public async Task UnlinkAsync(User user, Guid fileId, Guid sourceId, CancellationToken ct = default)
    {
        Demand(user);
        var doc = Document.FromJson(await rooms.ReadJsonAsync(fileId, ct));
        var (ops, uses) = LinkedLibraries.Removal(doc, sourceId);
        if (uses > 0) throw new ApiException(409, $"This file still uses {uses} of the library's components or variables. Detach or delete those instances and unbind those variables first.");
        if (ops.Count > 0) await rooms.ApplyAsServerAsync(fileId, [ops], user.FullName, ct);
    }
}
