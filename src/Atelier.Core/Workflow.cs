using System.Text.Json.Nodes;

namespace Atelier.Core;

/// <summary>
/// The parts of a file: the shared design system ("shared": the root, shared pages, token collections) and each site (its site
/// node and its pages, with everything on them). Access, review scopes and approvals all work per part.
/// </summary>
public static class Parts
{
    public const string Shared = Site.Shared;

    /// <summary>The part a node belongs to: its page's site, a site node's key, else "shared".</summary>
    public static string OwnerOf(Document doc, string id, Dictionary<string, string>? memo = null)
    {
        var path = new List<string>();
        string owner = Shared;
        for (var n = doc.Get(id); n != null;)
        {
            var nid = n["id"]!.GetValue<string>();
            if (memo != null && memo.TryGetValue(nid, out var known)) { owner = known; break; }
            path.Add(nid);
            var t = Document.TypeOf(n);
            if (t == NodeTypes.Site) { owner = Str(n["siteKey"]) is { Length: > 0 } k ? k : Shared; break; }
            if (t == NodeTypes.Page) { owner = Str(n["site"]) is { Length: > 0 } k ? k : Shared; break; }
            n = Document.ParentOf(n) is { } p ? doc.Get(p) : null;
        }
        if (memo != null) foreach (var p in path) memo[p] = owner;
        return owner;
    }

    public static string? Str(JsonNode? v) => v is JsonValue j && j.TryGetValue<string>(out var s) ? s : null;

    /// <summary>Every node, grouped by part.</summary>
    public static Dictionary<string, Dictionary<string, JsonObject>> Partition(Document doc)
    {
        var memo = new Dictionary<string, string>(StringComparer.Ordinal);
        var parts = new Dictionary<string, Dictionary<string, JsonObject>>(StringComparer.Ordinal);
        foreach (var (id, n) in doc.Nodes)
        {
            var owner = OwnerOf(doc, id, memo);
            if (!parts.TryGetValue(owner, out var d)) parts[owner] = d = new(StringComparer.Ordinal);
            d[id] = n;
        }
        return parts;
    }

    /// <summary>What differs between two versions, per part: which pages, frames, components, token collections and sites changed.</summary>
    public static List<PartChanges> Diff(Document before, Document after)
    {
        var a = Partition(before);
        var b = Partition(after);
        var result = new List<PartChanges>();
        foreach (var owner in a.Keys.Union(b.Keys).OrderBy(k => k == Shared ? "" : k, StringComparer.Ordinal))
        {
            var x = a.GetValueOrDefault(owner) ?? [];
            var y = b.GetValueOrDefault(owner) ?? [];
            var pc = new PartChanges { Part = owner };
            var items = new Dictionary<string, ChangedItem>(StringComparer.Ordinal);
            void Touch(Document d, string id, string how)
            {
                var (itemId, node) = ItemOf(d, id);
                if (!items.TryGetValue(itemId, out var it))
                    items[itemId] = it = new ChangedItem { Id = itemId, Name = Str(node?["name"]) ?? itemId, Type = node is null ? "" : Document.TypeOf(node), Page = PageName(d, itemId), PageId = PageIdOf(d, itemId) };
                if (itemId == id) it.Change = how;
                else if (it.Change == "") it.Change = "changed";
            }
            foreach (var (id, n) in y)
                if (!x.TryGetValue(id, out var old)) { pc.Added++; Touch(after, id, "added"); }
                else if (!JsonNode.DeepEquals(old, n)) { pc.Changed++; Touch(after, id, "changed"); }
            foreach (var id in x.Keys)
                if (!y.ContainsKey(id)) { pc.Removed++; Touch(before, id, "removed"); }
            if (pc.Added + pc.Changed + pc.Removed == 0) continue;
            // A page that's added or removed as a whole stands for everything on it.
            var whole = items.Values.Where(i => i.Type == NodeTypes.Page && i.Change is "added" or "removed").Select(i => i.Id).ToHashSet();
            pc.Items = items.Values.Where(i => i.Type == NodeTypes.Page || !whole.Contains(i.PageId))
                .OrderBy(i => i.Type is NodeTypes.Site or NodeTypes.Collection ? 0 : 1).ThenBy(i => i.Page).ThenBy(i => i.Type == NodeTypes.Page ? 0 : 1).ThenBy(i => i.Name).Take(100).ToList();
            result.Add(pc);
        }
        return result;
    }

    /// <summary>The thing people would name for a changed node: a page's top-level layer, a page, a token collection, a site.</summary>
    private static (string Id, JsonObject? Node) ItemOf(Document d, string id)
    {
        var n = d.Get(id);
        while (n != null)
        {
            var t = Document.TypeOf(n);
            if (t is NodeTypes.Page or NodeTypes.Collection or NodeTypes.Site or NodeTypes.Root) return (n["id"]!.GetValue<string>(), n);
            var parent = Document.ParentOf(n) is { } p ? d.Get(p) : null;
            if (parent != null && Document.TypeOf(parent) == NodeTypes.Page) return (n["id"]!.GetValue<string>(), n);
            n = parent;
        }
        return (id, null);
    }

    private static string PageIdOf(Document d, string id)
    {
        for (var n = d.Get(id); n != null; n = Document.ParentOf(n) is { } p ? d.Get(p) : null)
            if (Document.TypeOf(n) == NodeTypes.Page) return n["id"]!.GetValue<string>();
        return "";
    }

    private static string PageName(Document d, string id)
    {
        for (var n = d.Get(id); n != null; n = Document.ParentOf(n) is { } p ? d.Get(p) : null)
            if (Document.TypeOf(n) == NodeTypes.Page) return Str(n["name"]) ?? "";
        return "";
    }

    /// <summary>
    /// The approved version with the given parts taken from <paramref name="proposed"/>: everything in those parts as proposed,
    /// every other part as approved. Throws when the result would show instances of components that aren't in it.
    /// </summary>
    public static Document Merge(Document approved, Document proposed, IEnumerable<string> scopes)
    {
        var set = scopes.ToHashSet(StringComparer.Ordinal);
        var memoA = new Dictionary<string, string>(StringComparer.Ordinal);
        var memoP = new Dictionary<string, string>(StringComparer.Ordinal);
        var result = new Document { Version = approved.Version };
        foreach (var (id, n) in approved.Nodes)
            if (!set.Contains(OwnerOf(approved, id, memoA))) result.Nodes[id] = (JsonObject)n.DeepClone();
        foreach (var (id, n) in proposed.Nodes)
            if (set.Contains(OwnerOf(proposed, id, memoP))) result.Nodes[id] = (JsonObject)n.DeepClone();
        if (!result.Nodes.ContainsKey(Document.RootId)) throw new DocumentException("The approved version lost its root.");
        // Nodes whose parent isn't there (moved into a part that isn't being approved) are left out with their contents.
        bool removed;
        do
        {
            removed = false;
            foreach (var (id, n) in result.Nodes.ToList())
                if (Document.ParentOf(n) is { } p && !result.Nodes.ContainsKey(p)) { result.Nodes.Remove(id); removed = true; }
        } while (removed);
        var missing = result.Nodes.Values
            .Where(n => Document.TypeOf(n) == NodeTypes.Instance && (Str(n["componentId"]) is not { } c || result.Get(c) is not { } comp || Document.TypeOf(comp) != NodeTypes.Component))
            .Select(n => Str(n["componentId"]) is { } c && proposed.Get(c) is { } pc ? Str(pc["name"]) ?? c : "a deleted component")
            .Distinct().ToList();
        if (missing.Count > 0)
            throw new DocumentException($"This uses {string.Join(", ", missing.Take(5))} from parts that aren't approved yet. Include those parts (usually the shared design system) in the review, or approve them first.");
        return result;
    }
}

public sealed class PartChanges
{
    public string Part { get; set; } = "";
    public int Added { get; set; }
    public int Changed { get; set; }
    public int Removed { get; set; }
    public List<ChangedItem> Items { get; set; } = [];
}

public sealed class ChangedItem
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string Type { get; set; } = "";
    public string Page { get; set; } = "";
    [System.Text.Json.Serialization.JsonIgnore] public string PageId { get; set; } = "";
    /// <summary>added, changed or removed.</summary>
    public string Change { get; set; } = "";
}

/// <summary>Refuses edits to parts of a file (the shared design system or sites) the person hasn't been given.</summary>
public sealed class SiteGuard(User user, IReadOnlyDictionary<string, string> siteNames) : IEditGuard
{
    public string Label(string part) => part == Parts.Shared ? "the shared design system" : $"the {siteNames.GetValueOrDefault(part, part)} site";

    private void Check(Document doc, string id)
    {
        var owner = Parts.OwnerOf(doc, id);
        if (!user.CanWorkOn(owner)) throw new DocumentException($"You can't change {Label(owner)}. Ask an admin for access.");
    }

    public void Before(Document doc, JsonObject op)
    {
        var kind = Parts.Str(op["op"]);
        var id = Parts.Str(op["id"]);
        if (kind is "set" or "move" or "delete" && id != null && doc.Get(id) is { } node)
        {
            Check(doc, id);
            if (kind == "set" && Document.TypeOf(node) == NodeTypes.Site && op["props"] is JsonObject props && props.ContainsKey("siteKey"))
                throw new DocumentException("A site's key can't change. Add the other site instead.");
            if (kind == "set" && op["props"] is JsonObject pp && pp.ContainsKey("site") && Document.TypeOf(node) != NodeTypes.Page)
                throw new DocumentException("Only pages belong to a site.");
        }
    }

    public void After(Document doc, JsonObject op)
    {
        var kind = Parts.Str(op["op"]);
        var id = kind == "create" ? Parts.Str(op["node"]?["id"]) : Parts.Str(op["id"]);
        if (id is null || doc.Get(id) is not { } node) return;
        if (kind is "create" or "set" or "move") Check(doc, id);
        if (kind == "create" && Document.TypeOf(node) == NodeTypes.Site)
        {
            var key = Parts.Str(node["siteKey"]);
            if (!Site.ValidKey(key)) throw new DocumentException("A site needs a site key.");
            if (doc.Nodes.Values.Count(n => Document.TypeOf(n) == NodeTypes.Site && Parts.Str(n["siteKey"]) == key) > 1)
                throw new DocumentException("That site is already in this file.");
        }
        if (Document.TypeOf(node) == NodeTypes.Page && Parts.Str(node["site"]) is { Length: > 0 } s && !Site.ValidKey(s))
            throw new DocumentException("A page's site must be a site key.");
    }
}

/// <summary>The approved version of each file (made on first use for files from before approvals: their content then is approved).</summary>
public sealed class ApprovalStore(IAtelierStore store, RoomManager rooms)
{
    public async Task<ApprovedVersion> GetAsync(Guid fileId, CancellationToken ct = default)
    {
        if (await store.GetApprovedAsync(fileId, ct) is { } a) return a;
        _ = await store.GetFileAsync(fileId, ct) ?? throw new DocumentException("There's no such file.");
        var created = new ApprovedVersion { FileId = fileId, Number = 1, ApprovedBy = "Atelier (approved when approvals were turned on)", Json = await rooms.ReadJsonAsync(fileId, ct) };
        await store.SaveApprovedAsync(created, ct);
        return created;
    }
}

/// <summary>Review requests: designers share draft changes; approvers approve them (making a new approved version) or ask for changes.</summary>
public sealed class ReviewService(IAtelierStore store, RoomManager rooms, ApprovalStore approvals, NotificationService? notes = null)
{
    private Task Tell(string kind, Review r, User actor, string? text = null, IReadOnlyCollection<Guid>? only = null) =>
        notes?.ReviewAsync(kind, r, actor, text, only) ?? Task.CompletedTask;

    public sealed class ReviewException(int status, string message) : Exception(message) { public int Status { get; } = status; }

    public static string Display(User u) => u.FullName.Length > 0 ? u.FullName : u.UserName;

    /// <summary>What the draft changes against the approved version.</summary>
    public async Task<(ApprovedVersion Approved, List<PartChanges> Changes)> ChangesAsync(Guid fileId, CancellationToken ct = default)
    {
        var approved = await approvals.GetAsync(fileId, ct);
        var draft = Document.FromJson(await rooms.ReadJsonAsync(fileId, ct));
        return (approved, Parts.Diff(Document.FromJson(approved.Json), draft));
    }

    public static bool CanView(User u, Review r) =>
        u.Role == Roles.Admin || r.RequestedById == u.Id || r.ReviewerIds.Contains(u.Id) || (Roles.CanEdit(u.Role) && r.Scopes.Any(u.CanWorkOn));

    public static bool CanDecide(User u, Review r) =>
        Roles.CanApprove(u.Role) && r.Scopes.All(u.CanWorkOn) && (u.Role == Roles.Admin || r.RequestedById != u.Id);

    public async Task<Review> CreateAsync(User user, Guid fileId, string? title, string? note, List<string>? scopes, List<Guid>? reviewerIds, CancellationToken ct = default)
    {
        if (!Roles.CanEdit(user.Role)) throw new ReviewException(403, "Viewers can't ask for reviews.");
        _ = await store.GetFileAsync(fileId, ct) ?? throw new ReviewException(404, "There's no such file.");
        var draftJson = await rooms.ReadJsonAsync(fileId, ct);
        var approved = await approvals.GetAsync(fileId, ct);
        var changed = Parts.Diff(Document.FromJson(approved.Json), Document.FromJson(draftJson)).Select(c => c.Part).ToList();
        var want = scopes is { Count: > 0 } ? scopes.Distinct().ToList() : changed.Where(user.CanWorkOn).ToList();
        if (want.Count == 0) throw new ReviewException(400, changed.Count == 0 ? "The draft has no changes since the approved version." : "None of the changed parts are yours to send for review.");
        foreach (var s in want)
        {
            if (!changed.Contains(s)) throw new ReviewException(400, $"{(s == Parts.Shared ? "The shared design system" : s)} has no changes to review.");
            if (!user.CanWorkOn(s)) throw new ReviewException(403, $"You don't have access to {(s == Parts.Shared ? "the shared design system" : s)}.");
        }
        var reviewers = await ReviewersAsync(reviewerIds, ct);
        var number = (await store.ListReviewsAsync(fileId, ct)).Select(r => r.Number).DefaultIfEmpty(0).Max() + 1;
        var t = (title ?? "").Trim();
        var r = new Review
        {
            FileId = fileId, Number = number, Title = t.Length == 0 ? $"Changes to {string.Join(", ", want)}" : t[..Math.Min(t.Length, 200)],
            Note = Trim(note, 4000), Scopes = want, RequestedById = user.Id, RequestedBy = Display(user), ReviewerIds = reviewers,
            SnapshotJson = draftJson, BaseApproved = approved.Number,
        };
        r.Events.Add(new ReviewEvent { Kind = "requested", ById = user.Id, By = Display(user), Text = r.Note });
        await store.SaveReviewAsync(r, ct);
        await Tell(NotificationService.Requested, r, user, r.Note);
        return r;
    }

    private async Task<List<Guid>> ReviewersAsync(List<Guid>? ids, CancellationToken ct)
    {
        if (ids is not { Count: > 0 }) return [];
        var users = (await store.ListUsersAsync(ct)).ToDictionary(u => u.Id);
        return ids.Distinct().Where(users.ContainsKey).Take(20).ToList();
    }

    private static string Trim(string? s, int max) { var t = (s ?? "").Trim(); return t.Length > max ? t[..max] : t; }

    public async Task<Review> GetAsync(User user, Guid id, CancellationToken ct = default)
    {
        var r = await store.GetReviewAsync(id, ct) ?? throw new ReviewException(404, "There's no such review.");
        return CanView(user, r) ? r : throw new ReviewException(403, "This review hasn't been shared with you.");
    }

    public async Task<Review> CommentAsync(User user, Guid id, string? text, CancellationToken ct = default)
    {
        var r = await GetAsync(user, id, ct);
        var t = Trim(text, 4000);
        if (t.Length == 0) throw new ReviewException(400, "Write a comment.");
        r.Events.Add(new ReviewEvent { Kind = "comment", ById = user.Id, By = Display(user), Text = t });
        r.UpdatedUtc = DateTime.UtcNow;
        await store.SaveReviewAsync(r, ct);
        await Tell(NotificationService.Comment, r, user, t);
        return r;
    }

    public async Task<Review> ShareAsync(User user, Guid id, List<Guid>? reviewerIds, CancellationToken ct = default)
    {
        var r = await GetAsync(user, id, ct);
        if (r.RequestedById != user.Id && !Roles.CanApprove(user.Role)) throw new ReviewException(403, "Only the person who asked for the review can share it.");
        var before = r.ReviewerIds.ToHashSet();
        r.ReviewerIds = r.ReviewerIds.Union(await ReviewersAsync(reviewerIds, ct)).Take(20).ToList();
        r.UpdatedUtc = DateTime.UtcNow;
        await store.SaveReviewAsync(r, ct);
        await Tell(NotificationService.Shared, r, user, r.Note, r.ReviewerIds.Where(i => !before.Contains(i)).ToList());
        return r;
    }

    /// <summary>The requester sends the draft as it is now (after making the asked-for changes): the review is open again.</summary>
    public async Task<Review> UpdateAsync(User user, Guid id, string? note, CancellationToken ct = default)
    {
        var r = await GetAsync(user, id, ct);
        if (r.RequestedById != user.Id && user.Role != Roles.Admin) throw new ReviewException(403, "Only the person who asked for the review can update it.");
        if (r.Status is ReviewStatus.Approved or ReviewStatus.Withdrawn) throw new ReviewException(409, "This review is closed. Ask for a new one.");
        var draftJson = await rooms.ReadJsonAsync(r.FileId, ct);
        var approved = await approvals.GetAsync(r.FileId, ct);
        var changed = Parts.Diff(Document.FromJson(approved.Json), Document.FromJson(draftJson)).Select(c => c.Part).ToHashSet();
        var scopes = r.Scopes.Where(changed.Contains).ToList();
        if (scopes.Count == 0) throw new ReviewException(400, "The draft has no changes left in this review's parts.");
        r.Scopes = scopes;
        r.SnapshotJson = draftJson;
        r.BaseApproved = approved.Number;
        r.Status = ReviewStatus.Open;
        r.Events.Add(new ReviewEvent { Kind = "updated", ById = user.Id, By = Display(user), Text = Trim(note, 4000) });
        r.UpdatedUtc = DateTime.UtcNow;
        await store.SaveReviewAsync(r, ct);
        await Tell(NotificationService.Updated, r, user, Trim(note, 4000));
        return r;
    }

    public async Task<Review> WithdrawAsync(User user, Guid id, CancellationToken ct = default)
    {
        var r = await GetAsync(user, id, ct);
        if (r.RequestedById != user.Id && user.Role != Roles.Admin) throw new ReviewException(403, "Only the person who asked for the review can withdraw it.");
        if (r.Status == ReviewStatus.Approved) throw new ReviewException(409, "This review is already approved.");
        r.Status = ReviewStatus.Withdrawn;
        r.Events.Add(new ReviewEvent { Kind = "withdrawn", ById = user.Id, By = Display(user) });
        r.UpdatedUtc = DateTime.UtcNow;
        await store.SaveReviewAsync(r, ct);
        await Tell(NotificationService.Withdrawn, r, user);
        return r;
    }

    public async Task<Review> RequestChangesAsync(User user, Guid id, string? note, CancellationToken ct = default)
    {
        var r = await GetAsync(user, id, ct);
        Decidable(user, r);
        var t = Trim(note, 4000);
        if (t.Length == 0) throw new ReviewException(400, "Say what should change.");
        r.Status = ReviewStatus.ChangesRequested;
        r.Events.Add(new ReviewEvent { Kind = "changes-requested", ById = user.Id, By = Display(user), Text = t });
        r.UpdatedUtc = DateTime.UtcNow;
        await store.SaveReviewAsync(r, ct);
        await Tell(NotificationService.ChangesRequested, r, user, t);
        return r;
    }

    private static void Decidable(User user, Review r)
    {
        if (r.Status != ReviewStatus.Open) throw new ReviewException(409, r.Status == ReviewStatus.ChangesRequested ? "Changes were requested: the designer updates the review first." : "This review is closed.");
        if (!Roles.CanApprove(user.Role)) throw new ReviewException(403, "Only approvers and admins can approve or ask for changes.");
        if (user.Role != Roles.Admin && r.RequestedById == user.Id) throw new ReviewException(403, "Someone else has to approve your own changes.");
        if (!r.Scopes.All(user.CanWorkOn)) throw new ReviewException(403, "This review covers parts you don't have access to.");
    }

    /// <summary>What approving would make: the approved version with this review's parts taken from its snapshot.</summary>
    public async Task<(ApprovedVersion Before, Document After)> PreviewAsync(User user, Guid id, CancellationToken ct = default)
    {
        var r = await GetAsync(user, id, ct);
        var approved = await approvals.GetAsync(r.FileId, ct);
        return (approved, Parts.Merge(Document.FromJson(approved.Json), Document.FromJson(r.SnapshotJson), r.Scopes));
    }

    public async Task<(Review Review, ApprovedVersion Approved)> ApproveAsync(User user, Guid id, string? note, CancellationToken ct = default)
    {
        var r = await GetAsync(user, id, ct);
        Decidable(user, r);
        var current = await approvals.GetAsync(r.FileId, ct);
        Document merged;
        try { merged = Parts.Merge(Document.FromJson(current.Json), Document.FromJson(r.SnapshotJson), r.Scopes); }
        catch (DocumentException e) { throw new ReviewException(409, e.Message); }
        var next = new ApprovedVersion { FileId = r.FileId, Number = current.Number + 1, ApprovedBy = Display(user), ReviewId = r.Id, Json = merged.ToJson(),
            Note = Trim(note, 4000), Parts = [.. r.Scopes] };
        await store.SaveApprovedAsync(next, ct);
        r.Status = ReviewStatus.Approved;
        r.ApprovedNumber = next.Number;
        r.Events.Add(new ReviewEvent { Kind = "approved", ById = user.Id, By = Display(user), Text = Trim(note, 4000) });
        r.UpdatedUtc = DateTime.UtcNow;
        await store.SaveReviewAsync(r, ct);
        await Tell(NotificationService.Approved, r, user, Trim(note, 4000));
        return (r, next);
    }
}

/// <summary>
/// The approved versions of a file, kept forever: look at any of them, see what each changed, and restore one (the whole file
/// or some of its parts) as a new approved version. Restoring can also put those parts of the draft back the same way.
/// </summary>
public sealed class HistoryService(IAtelierStore store, RoomManager rooms, ApprovalStore approvals, NotificationService? notes = null)
{
    public async Task<IReadOnlyList<ApprovedVersion>> ListAsync(Guid fileId, CancellationToken ct = default)
    {
        await approvals.GetAsync(fileId, ct);
        return await store.ListApprovedAsync(fileId, ct);
    }

    public async Task<ApprovedVersion> GetAsync(Guid fileId, int number, CancellationToken ct = default) =>
        await store.GetApprovedAsync(fileId, number, ct) ?? throw new ReviewService.ReviewException(404, $"Version {number} isn't kept (it was approved before Atelier kept history).");

    /// <summary>What a version changed compared with the one before it that's kept.</summary>
    public async Task<(ApprovedVersion? Before, ApprovedVersion After, List<PartChanges> Changes)> ChangesAsync(Guid fileId, int number, CancellationToken ct = default)
    {
        var after = await GetAsync(fileId, number, ct);
        var older = (await store.ListApprovedAsync(fileId, ct)).Where(v => v.Number < number).Select(v => v.Number).DefaultIfEmpty(-1).Max();
        var before = older >= 0 ? await store.GetApprovedAsync(fileId, older, ct) : null;
        var afterDoc = Document.FromJson(after.Json);
        Document baseDoc;
        if (before is not null) baseDoc = Document.FromJson(before.Json);
        else { baseDoc = new Document(); baseDoc.Nodes[Document.RootId] = (JsonObject)afterDoc.Nodes[Document.RootId].DeepClone(); }
        return (before, after, Parts.Diff(baseDoc, afterDoc));
    }

    public async Task<ApprovedVersion> RestoreAsync(User user, Guid fileId, int number, List<string>? parts, string? note, bool resetDraft, CancellationToken ct = default)
    {
        if (!Roles.CanApprove(user.Role)) throw new ReviewService.ReviewException(403, "Only approvers and admins can restore versions.");
        var current = await approvals.GetAsync(fileId, ct);
        if (number == current.Number) throw new ReviewService.ReviewException(400, "That's the approved version already.");
        var target = await GetAsync(fileId, number, ct);
        var targetDoc = Document.FromJson(target.Json);
        var currentDoc = Document.FromJson(current.Json);
        var differing = Parts.Diff(currentDoc, targetDoc).Select(c => c.Part).ToList();
        var chosen = parts is { Count: > 0 } ? parts.Distinct().ToList() : differing;
        if (chosen.Count == 0) throw new ReviewService.ReviewException(400, "That version is the same as the approved one.");
        foreach (var part in chosen)
            if (!user.CanWorkOn(part)) throw new ReviewService.ReviewException(403, $"You don't have access to {(part == Parts.Shared ? "the shared design system" : part)}.");
        Document merged;
        try { merged = Parts.Merge(currentDoc, targetDoc, chosen); }
        catch (DocumentException e) { throw new ReviewService.ReviewException(409, e.Message); }
        var t = (note ?? "").Trim();
        var next = new ApprovedVersion
        {
            FileId = fileId, Number = current.Number + 1, ApprovedBy = ReviewService.Display(user), Json = merged.ToJson(), RestoredFrom = number,
            Parts = chosen.Count == differing.Count && differing.All(chosen.Contains) ? [] : chosen,
            Note = t.Length > 0 ? (t.Length > 4000 ? t[..4000] : t) : $"Restored version {number}" + (chosen.Count < differing.Count ? $" ({string.Join(", ", chosen)})" : ""),
        };
        await store.SaveApprovedAsync(next, ct);
        if (resetDraft)
        {
            var draft = Document.FromJson(await rooms.ReadJsonAsync(fileId, ct));
            var batches = ReplaceOps(draft, targetDoc, chosen);
            if (batches.Count > 0) await rooms.ApplyAsServerAsync(fileId, batches, ReviewService.Display(user), ct);
        }
        if (notes != null) await notes.RestoredAsync(fileId, next, user, ct);
        return next;
    }

    /// <summary>
    /// Edits that make the given parts of <paramref name="draft"/> the same as in <paramref name="target"/>: creates (parents and
    /// components first), property changes and moves, then deletes. Worked out by applying each edit to a copy, so every batch fits.
    /// </summary>
    public static List<JsonArray> ReplaceOps(Document draft, Document target, IReadOnlyCollection<string> parts)
    {
        var set = parts.ToHashSet(StringComparer.Ordinal);
        var work = Document.FromJson(draft.ToJson());
        var memoD = new Dictionary<string, string>(StringComparer.Ordinal);
        var memoT = new Dictionary<string, string>(StringComparer.Ordinal);
        var want = target.Nodes.Where(kv => set.Contains(Parts.OwnerOf(target, kv.Key, memoT))).ToDictionary(kv => kv.Key, kv => kv.Value, StringComparer.Ordinal);
        var drop = draft.Nodes.Keys.Where(id => set.Contains(Parts.OwnerOf(draft, id, memoD)) && !want.ContainsKey(id)).ToList();
        var ops = new List<JsonObject>();
        bool Try(JsonObject op)
        {
            try { work.Apply([op.DeepClone()]); ops.Add(op); return true; } catch (DocumentException) { return false; }
        }
        // Existing nodes: properties, then place.
        foreach (var (id, t) in want)
        {
            if (work.Get(id) is not { } d || id == Document.RootId) continue;
            var props = new JsonObject();
            foreach (var (k, v) in t) if (k is not ("id" or "type" or "parent" or "key") && !JsonNode.DeepEquals(d[k], v)) props[k] = v?.DeepClone();
            foreach (var (k, _) in d) if (k is not ("id" or "type" or "parent" or "key") && !t.ContainsKey(k)) props[k] = null;
            if (props.Count > 0) Try(new JsonObject { ["op"] = "set", ["id"] = id, ["props"] = props });
        }
        // New nodes: as many passes as it takes for parents and components to exist first.
        var pending = want.Keys.Where(id => work.Get(id) is null).ToList();
        for (var pass = 0; pending.Count > 0 && pass < 64; pass++)
        {
            var left = new List<string>();
            foreach (var id in pending)
                if (!Try(new JsonObject { ["op"] = "create", ["node"] = want[id].DeepClone() })) left.Add(id);
            if (left.Count == pending.Count) break;
            pending = left;
        }
        foreach (var (id, t) in want)
            if (work.Get(id) is { } d && id != Document.RootId && (Parts.Str(d["parent"]) != Parts.Str(t["parent"]) || Parts.Str(d["key"]) != Parts.Str(t["key"])))
                Try(new JsonObject { ["op"] = "move", ["id"] = id, ["parent"] = t["parent"]!.DeepClone(), ["key"] = t["key"]!.DeepClone() });
        foreach (var id in drop)
            if (work.Get(id) is not null) Try(new JsonObject { ["op"] = "delete", ["id"] = id });
        return ops.Chunk(Document.MaxOpsPerBatch).Select(c => new JsonArray(c.Select(o => (JsonNode?)o).ToArray())).ToList();
    }
}
