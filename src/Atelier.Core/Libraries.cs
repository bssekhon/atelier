using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace Atelier.Core;

/// <summary>
/// Components shared across files. A file that uses another file's components gets a read-only copy of that file's approved
/// version: its shared components (on a page marked with <c>library</c>: the source file, its name, the version and the
/// pictures copied for it) and all its token collections (marked the same way). Instances anywhere in the file use those
/// copies. "Update components" makes the copy match the source's latest approved version, as edits in the draft (so they're
/// reviewed and approved like any other change). Only Atelier changes the copies: the room refuses people's edits to them.
/// </summary>
public static class LinkedLibraries
{
    public const string Prop = "library";

    /// <summary>The source file a node's copy came from, when it's part of a linked library (or is the library's page or collection).</summary>
    public static string? SourceOf(Document doc, string id)
    {
        for (var n = doc.Get(id); n != null; n = Document.ParentOf(n) is { } p ? doc.Get(p) : null)
        {
            if (n[Prop] is JsonObject lib && lib["fileId"]?.ToString() is { Length: > 0 } f) return f;
            var t = Document.TypeOf(n);
            if (t is NodeTypes.Page or NodeTypes.Root) return null;
        }
        return null;
    }

    /// <summary>The id a source node gets in the copy: stable, so updates find it again, and within the 64-character limit.</summary>
    public static string LocalId(Guid source, string id)
    {
        var prefix = "lb" + source.ToString("N")[..8] + "-";
        return prefix.Length + id.Length <= 64 ? prefix + id
            : prefix + Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(id)))[..32].ToLowerInvariant();
    }

    public static string PageId(Guid source) => LocalId(source, "library-page");

    /// <summary>The library pages in a document (one per source file).</summary>
    public static IEnumerable<JsonObject> Pages(Document doc) =>
        doc.Nodes.Values.Where(n => Document.TypeOf(n) == NodeTypes.Page && n[Prop] is JsonObject);

    /// <summary>Asset ids (pictures) the source nodes that are copied refer to, so they can be copied into the file first.</summary>
    public static HashSet<string> AssetsUsed(Document source)
    {
        var (nodes, _) = Pick(source);
        var ids = new HashSet<string>();
        foreach (var n in nodes)
        {
            if (Str(n["assetId"]) is { } a) ids.Add(a);
            foreach (var (_, ov) in (n["overrides"] as JsonObject) ?? [])
                if (Str(ov?["assetId"]) is { } oa) ids.Add(oa);
        }
        return ids;
    }

    private static string? Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    /// <summary>What's copied from a source document: its collections and variables, and its shared top-level components with what's inside them.</summary>
    private static (List<JsonObject> Nodes, List<string> Warnings) Pick(Document source)
    {
        var warnings = new List<string>();
        var picked = new List<JsonObject>();
        foreach (var c in source.Nodes.Values.Where(n => Document.TypeOf(n) == NodeTypes.Collection).OrderBy(n => Str(n["key"]), StringComparer.Ordinal))
        {
            picked.Add(c);
            picked.AddRange(source.Nodes.Values.Where(v => Document.ParentOf(v) == Str(c["id"])).OrderBy(v => Str(v["key"]), StringComparer.Ordinal));
        }
        var shared = source.Nodes.Values.Where(p => Document.TypeOf(p) == NodeTypes.Page && Str(p["site"]) is null or "").Select(p => Str(p["id"])!).ToHashSet();
        var top = source.Nodes.Values.Where(n => Document.TypeOf(n) == NodeTypes.Component && Document.ParentOf(n) is { } p && shared.Contains(p)).ToList();
        foreach (var comp in top)
        {
            picked.Add(comp);
            picked.AddRange(source.Descendants(Str(comp["id"])!));
        }
        var nested = source.Nodes.Values.Count(n => Document.TypeOf(n) == NodeTypes.Component && !top.Contains(n)
            && Parts.OwnerOf(source, Str(n["id"])!) == Parts.Shared && !picked.Contains(n));
        if (nested > 0) warnings.Add($"{nested} component(s) inside frames weren't shared: only components placed straight on a page are. Move them out of their frames in the source file.");
        return (picked, warnings);
    }

    public sealed record Plan(JsonArray Ops, int Created, int Updated, int Removed, int Kept, int Components, List<string> Warnings);

    /// <summary>
    /// The edits that make <paramref name="target"/>'s copy of <paramref name="sourceId"/> match <paramref name="source"/> (its approved
    /// version). <paramref name="assets"/> maps the source's picture ids to the copies made in the target file.
    /// </summary>
    public static Plan Build(Document target, Document source, Guid sourceId, string sourceName, int version, IReadOnlyDictionary<string, string> assets)
    {
        var (nodes, warnings) = Pick(source);
        var map = nodes.ToDictionary(n => Str(n["id"])!, n => LocalId(sourceId, Str(n["id"])!));
        var pageId = PageId(sourceId);
        var srcPageOf = new Dictionary<string, string>();
        foreach (var n in nodes.Where(n => Document.TypeOf(n) == NodeTypes.Component && source.Get(Document.ParentOf(n) ?? "") is { } p && Document.TypeOf(p) == NodeTypes.Page))
            srcPageOf[Str(n["id"])!] = Document.ParentOf(n)!;

        // Keys after the target's own root children for the page and collections that are new; existing copies keep theirs.
        var lastRoot = target.Nodes.Values.Where(n => Document.ParentOf(n) == Document.RootId).Select(n => Str(n["key"]) ?? "").DefaultIfEmpty("").Max(StringComparer.Ordinal);
        string NewRootKey() { lastRoot = FractionalIndex.Between(lastRoot is { Length: > 0 } ? lastRoot : null, null); return lastRoot; }

        var assetList = new JsonObject();
        foreach (var (k, v) in assets) assetList[k] = v;
        var desired = new List<JsonObject>
        {
            new()
            {
                ["id"] = pageId, ["type"] = NodeTypes.Page, ["parent"] = Document.RootId,
                ["key"] = Str(target.Get(pageId)?["key"]) ?? NewRootKey(), ["name"] = $"Library: {sourceName}",
                [Prop] = new JsonObject { ["fileId"] = sourceId.ToString(), ["name"] = sourceName, ["version"] = version, ["assets"] = assetList },
            },
        };

        // Top-level components: each source page's components keep their layout, pages stacked one under another.
        var offsets = new Dictionary<string, (double Dx, double Dy)>();
        double y = 0;
        foreach (var group in srcPageOf.GroupBy(kv => kv.Value))
        {
            var comps = group.Select(kv => source.Get(kv.Key)!).ToList();
            double Num(JsonObject n, string k) => n[k] is JsonValue v && v.TryGetValue<double>(out var d) ? d : 0;
            var minX = comps.Min(c => Num(c, "x"));
            var minY = comps.Min(c => Num(c, "y"));
            var maxY = comps.Max(c => Num(c, "y") + Num(c, "h"));
            offsets[group.Key] = (-minX, y - minY);
            y += maxY - minY + 200;
        }

        var skipped = 0;
        foreach (var n in nodes)
        {
            var id = Str(n["id"])!;
            var copy = (JsonObject)n.DeepClone();
            copy["id"] = map[id];
            var parent = Document.ParentOf(n);
            var type = Document.TypeOf(n);
            if (type == NodeTypes.Collection)
            {
                copy["parent"] = Document.RootId;
                copy["key"] = Str(target.Get(map[id])?["key"]) ?? NewRootKey();
                copy[Prop] = new JsonObject { ["fileId"] = sourceId.ToString(), ["name"] = sourceName };
            }
            else if (srcPageOf.TryGetValue(id, out var srcPage))
            {
                copy["parent"] = pageId;
                var (dx, dy) = offsets[srcPage];
                copy["x"] = Math.Round((copy["x"] is JsonValue xv && xv.TryGetValue<double>(out var x0) ? x0 : 0) + dx, 2);
                copy["y"] = Math.Round((copy["y"] is JsonValue yv && yv.TryGetValue<double>(out var y0) ? y0 : 0) + dy, 2);
            }
            else copy["parent"] = parent is not null && map.TryGetValue(parent, out var mp) ? mp : pageId;

            // What a copy refers to is the copy's: components, variables, collections (modes), override paths, pictures.
            if (type == NodeTypes.Instance)
            {
                if (Str(n["componentId"]) is not { } cid || !map.TryGetValue(cid, out var mc)) { skipped++; continue; }
                copy["componentId"] = mc;
            }
            if (copy["vars"] is JsonObject vars)
                foreach (var (prop, v) in vars.ToList())
                    if (Str(v) is { } vid && map.TryGetValue(vid, out var mv)) vars[prop] = mv; else vars.Remove(prop);
            if (copy["modes"] is JsonObject modes)
            {
                var next = new JsonObject();
                foreach (var (col, mode) in modes) if (map.TryGetValue(col, out var mcol)) next[mcol] = mode?.DeepClone();
                copy["modes"] = next;
            }
            if (copy["overrides"] is JsonObject ovs)
            {
                var next = new JsonObject();
                foreach (var (path, ov) in ovs)
                {
                    var segs = path.Split('/');
                    if (!segs.All(map.ContainsKey)) continue;
                    var o = (JsonObject?)ov?.DeepClone() ?? [];
                    if (Str(o["assetId"]) is { } oa) { if (assets.TryGetValue(oa, out var ma)) o["assetId"] = ma; else o.Remove("assetId"); }
                    if (o["vars"] is JsonObject ovars)
                        foreach (var (prop, v) in ovars.ToList())
                            if (Str(v) is { } vid && map.TryGetValue(vid, out var mv)) ovars[prop] = mv; else ovars.Remove(prop);
                    next[string.Join('/', segs.Select(s => map[s]))] = o;
                }
                copy["overrides"] = next;
            }
            if (Str(copy["assetId"]) is { } aid) { if (assets.TryGetValue(aid, out var ma)) copy["assetId"] = ma; else copy.Remove("assetId"); }
            // Links to frames that aren't copied, and the Figma source (an update from Figma must not take these for its own).
            foreach (var k in new[] { "onClick", "startFrame", "figmaId", "site", Prop })
                if (!(k == Prop && type == NodeTypes.Collection)) copy.Remove(k);
            desired.Add(copy);
        }
        if (skipped > 0) warnings.Add($"{skipped} instance(s) of components that aren't shared were left out of the copy.");

        // Parents before children; instances after every component, so the components they show exist.
        var order = new List<JsonObject>();
        var byParent = desired.ToLookup(d => Str(d["parent"])!);
        var queue = new Queue<string>([Document.RootId]);
        var seen = new HashSet<string>();
        while (queue.Count > 0)
            foreach (var d in byParent[queue.Dequeue()].OrderBy(d => Str(d["key"]), StringComparer.Ordinal))
                if (seen.Add(Str(d["id"])!)) { order.Add(d); queue.Enqueue(Str(d["id"])!); }
        var final = order.Where(d => Document.TypeOf(d) != NodeTypes.Instance).Concat(order.Where(d => Document.TypeOf(d) == NodeTypes.Instance)).ToList();
        return Diff(target, final, sourceId.ToString(), warnings);
    }

    /// <summary>The ops from the target's current copy to <paramref name="desired"/>, tried on a scratch copy as they're added.</summary>
    private static Plan Diff(Document target, List<JsonObject> desired, string sourceId, List<string> warnings)
    {
        var scratch = Document.FromJson(target.ToJson());
        var ops = new JsonArray();
        int created = 0, updated = 0, removed = 0, kept = 0;
        bool Do(JsonObject op)
        {
            try { scratch.Apply(new JsonArray(op.DeepClone())); ops.Add(op); return true; }
            catch (DocumentException e) { if (warnings.Count < 20) warnings.Add($"Skipped a change to {op["id"] ?? op["node"]?["id"]}: {e.Message}"); return false; }
        }
        var reserved = new HashSet<string> { "id", "type", "parent", "key" };
        var wanted = desired.Select(d => Str(d["id"])!).ToHashSet();
        foreach (var d in desired)
        {
            var id = Str(d["id"])!;
            var cur = scratch.Get(id);
            if (cur != null && Document.TypeOf(cur) != Document.TypeOf(d)) { if (Do(new JsonObject { ["op"] = "delete", ["id"] = id })) removed++; cur = null; }
            if (cur is null) { if (Do(new JsonObject { ["op"] = "create", ["node"] = d.DeepClone() })) created++; continue; }
            if (Document.ParentOf(cur) != Str(d["parent"]) || Str(cur["key"]) != Str(d["key"]))
                Do(new JsonObject { ["op"] = "move", ["id"] = id, ["parent"] = d["parent"]!.DeepClone(), ["key"] = d["key"]!.DeepClone() });
            var props = new JsonObject();
            foreach (var (k, v) in d) if (!reserved.Contains(k) && cur[k]?.ToJsonString() != v?.ToJsonString()) props[k] = v?.DeepClone();
            foreach (var (k, _) in cur.ToList()) if (!reserved.Contains(k) && !d.ContainsKey(k)) props[k] = null;
            if (props.Count > 0 && Do(new JsonObject { ["op"] = "set", ["id"] = id, ["props"] = props })) updated++;
        }
        // Copies no longer in the source: removed, unless the file still uses them (instances outside the copy, bound variables).
        var used = UsedOutside(scratch);
        var gone = scratch.Nodes.Values.Where(n => SourceOf(scratch, Str(n["id"])!) == sourceId && !wanted.Contains(Str(n["id"])!)).Select(n => Str(n["id"])!).ToList();
        foreach (var id in gone)
        {
            if (scratch.Get(id) is null) continue;
            var subtree = scratch.Descendants(id).Select(n => Str(n["id"])!).Append(id).ToList();
            if (subtree.Any(used.Contains)) { kept++; continue; }
            if (gone.Any(g => g != id && scratch.IsAncestor(g, id))) continue;   // its ancestor goes, and takes it
            if (Do(new JsonObject { ["op"] = "delete", ["id"] = id })) removed++;
        }
        if (kept > 0) warnings.Add($"{kept} component(s) or variable(s) were removed from the library but this file still uses them, so their copies stay until you stop using them.");
        var components = desired.Count(d => Document.TypeOf(d) == NodeTypes.Component && Str(d["parent"]) == Str(desired[0]["id"]));
        return new Plan(ops, created, updated, removed, kept, components, warnings);
    }

    /// <summary>Library copies the file's own layers use: components their instances show, variables they're bound to.</summary>
    public static HashSet<string> UsedOutside(Document doc)
    {
        var used = new HashSet<string>();
        foreach (var n in doc.Nodes.Values)
        {
            var id = Str(n["id"])!;
            if (SourceOf(doc, id) != null) continue;
            if (Str(n["componentId"]) is { } c) used.Add(c);
            foreach (var (_, v) in (n["vars"] as JsonObject) ?? []) if (Str(v) is { } vid) used.Add(vid);
            foreach (var (_, ov) in (n["overrides"] as JsonObject) ?? [])
                foreach (var (_, v) in (ov?["vars"] as JsonObject) ?? []) if (Str(v) is { } vid) used.Add(vid);
        }
        return used;
    }

    /// <summary>The edits that take a library out of a file, or the reason it can't go (the file still uses it).</summary>
    public static (JsonArray Ops, int Uses) Removal(Document doc, Guid sourceId)
    {
        var src = sourceId.ToString();
        var mine = doc.Nodes.Values.Where(n => SourceOf(doc, Str(n["id"])!) == src).Select(n => Str(n["id"])!).ToHashSet();
        var uses = UsedOutside(doc).Count(mine.Contains);
        var ops = new JsonArray();
        if (uses > 0) return (ops, uses);
        foreach (var n in doc.Nodes.Values.Where(n => mine.Contains(Str(n["id"])!) && (Document.TypeOf(n) is NodeTypes.Collection || n[Prop] is JsonObject && Document.TypeOf(n) == NodeTypes.Page)))
            ops.Add(new JsonObject { ["op"] = "delete", ["id"] = Str(n["id"]) });
        return (ops, 0);
    }
}

/// <summary>Refuses people's edits to linked-library copies (only Atelier's own updates change them).</summary>
public sealed class LibraryGuard : IEditGuard
{
    private static string? Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    private static void Check(Document doc, string? id)
    {
        if (id is null || LinkedLibraries.SourceOf(doc, id) is null) return;
        var name = LinkedLibraries.Pages(doc).FirstOrDefault(p => p[LinkedLibraries.Prop]?["fileId"]?.ToString() == LinkedLibraries.SourceOf(doc, id))?[LinkedLibraries.Prop]?["name"]?.ToString() ?? "a linked library";
        throw new DocumentException($"This comes from {name}: change it in that file, then update the components here.");
    }

    public void Before(Document doc, JsonObject op)
    {
        if (Str(op["op"]) is "set" or "move" or "delete") Check(doc, Str(op["id"]));
    }

    public void After(Document doc, JsonObject op)
    {
        var kind = Str(op["op"]);
        Check(doc, kind == "create" ? Str(op["node"]?["id"]) : kind == "move" ? Str(op["id"]) : null);
        // Nobody marks their own nodes as a library's.
        if (kind is "create" or "set" && (op["node"]?[LinkedLibraries.Prop] ?? op["props"]?[LinkedLibraries.Prop]) is not null)
            throw new DocumentException("Only Atelier links libraries: use Libraries in the Assets panel.");
    }
}

/// <summary>Several guards, each checking every operation.</summary>
public sealed class Guards(params IEditGuard[] guards) : IEditGuard
{
    public void Before(Document doc, JsonObject op) { foreach (var g in guards) g.Before(doc, op); }
    public void After(Document doc, JsonObject op) { foreach (var g in guards) g.After(doc, op); }
}
