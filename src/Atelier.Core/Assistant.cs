using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace Atelier.Core;

/// <summary>
/// What the design assistant sees of a file: the page being worked on as an indented outline (ids, names, sizes, colours,
/// auto layout, text), the selection in full, the file's components and its variables. Kept within a character budget.
/// </summary>
public static class DesignContext
{
    public static string Build(Document doc, string? pageId, IReadOnlyList<string> selection, int budget = 90_000)
    {
        var sb = new StringBuilder();
        var vars = doc.Nodes.Values.Where(n => Str(n["type"]) == NodeTypes.Variable).ToDictionary(n => Str(n["id"])!, n => Str(n["name"]) ?? "");
        var pages = Children(doc, Document.RootId).Where(n => Str(n["type"]) == NodeTypes.Page).ToList();
        var page = pages.FirstOrDefault(p => Str(p["id"]) == pageId) ?? pages.FirstOrDefault();

        sb.Append("Pages: ").Append(string.Join(", ", pages.Select(p => $"\"{Str(p["name"]) ?? "Page"}\" #{Str(p["id"])}{(p["library"] is not null ? " (linked library, read-only)" : "")}"))).Append('\n');
        if (page != null)
        {
            sb.Append($"\n## The page being worked on: \"{Str(page["name"])}\" #{Str(page["id"])}\n");
            var lines = 0;
            Outline(doc, Str(page["id"])!, 0, sb, vars, ref lines, maxLines: 900, maxDepth: 12, budget: budget * 6 / 10);
            if (lines >= 900) sb.Append("  … (more layers not shown)\n");
        }

        var comps = doc.Nodes.Values.Where(n => Str(n["type"]) == NodeTypes.Component).ToList();
        if (comps.Count > 0)
        {
            sb.Append("\n## Components in the file (place them with action \"instance\")\n");
            foreach (var c in comps.Take(80))
            {
                var pg = PageOf(doc, c);
                sb.Append($"- \"{Str(c["name"])}\" #{Str(c["id"])} {Fmt(c["w"])}×{Fmt(c["h"])}{(Str(c["description"]) is { Length: > 0 } d ? $" — {Clip(d, 120)}" : "")}{(pg?["library"] is not null ? " (linked library)" : "")}\n");
                if (sb.Length > budget * 8 / 10) continue;
                var lines = 0;
                Outline(doc, Str(c["id"])!, 2, sb, vars, ref lines, maxLines: 25, maxDepth: 3, budget: budget * 8 / 10);
            }
        }

        var collections = doc.Nodes.Values.Where(n => Str(n["type"]) == NodeTypes.Collection).ToList();
        if (collections.Count > 0)
        {
            sb.Append("\n## Variables (bind them through props.vars, e.g. {\"vars\": {\"fill\": \"<variable id>\"}})\n");
            foreach (var col in collections)
            {
                var mode = (col["modeList"] as JsonArray)?.FirstOrDefault()?["id"]?.ToString();
                sb.Append($"Collection \"{Str(col["name"])}\":\n");
                foreach (var v in Children(doc, Str(col["id"])!).Take(150))
                    sb.Append($"- #{Str(v["id"])} \"{Str(v["name"])}\" {Str(v["kind"])} = {(mode != null ? v["values"]?[mode]?.ToJsonString() : "?")}\n");
            }
        }

        if (selection.Count > 0)
        {
            sb.Append("\n## Selected layers, in full (JSON)\n");
            foreach (var id in selection.Take(20))
            {
                var real = id.Split('/')[0];
                if (doc.Get(real) is not { } n) continue;
                if (id.Contains('/')) sb.Append($"(\"{id}\" is a layer inside instance #{real}: change it with action \"update\" and id \"{id}\"; it becomes an override)\n");
                var arr = new JsonArray(Subtree(doc, real).Take(200).Select(x => (JsonNode)Slim(x)).ToArray());
                var json = arr.ToJsonString();
                if (sb.Length + json.Length > budget) { sb.Append($"#{real}: too big to show in full.\n"); continue; }
                sb.Append(json).Append('\n');
            }
        }
        return sb.Length > budget ? sb.ToString(0, budget) + "\n… (cut short)" : sb.ToString();
    }

    private static void Outline(Document doc, string parentId, int indent, StringBuilder sb, Dictionary<string, string> vars, ref int lines, int maxLines, int maxDepth, int budget)
    {
        if (indent / 2 > maxDepth) return;
        foreach (var n in Children(doc, parentId))
        {
            if (lines >= maxLines || sb.Length > budget) { lines = maxLines; return; }
            lines++;
            sb.Append(' ', indent).Append("- ").Append(Line(n, doc, vars)).Append('\n');
            if (Str(n["type"]) is NodeTypes.Frame or NodeTypes.Component) Outline(doc, Str(n["id"])!, indent + 2, sb, vars, ref lines, maxLines, maxDepth, budget);
        }
    }

    private static string Line(JsonObject n, Document doc, Dictionary<string, string> vars)
    {
        var t = Str(n["type"]);
        var name = Str(n["name"]) ?? (t == NodeTypes.Instance ? Str(doc.Get(Str(n["componentId"]) ?? "")?["name"]) : null) ?? t ?? "";
        var b = new StringBuilder($"{t} \"{Clip(name, 40)}\" #{Str(n["id"])}");
        if (n["visible"]?.GetValue<bool>() == false) b.Append(" hidden");
        foreach (var k in new[] { "x", "y", "w", "h" }) if (n[k] is not null) b.Append($" {k}{Fmt(n[k])}");
        string Bound(string prop) => Str(n["vars"]?[prop]) is { } v ? $"→{vars.GetValueOrDefault(v, v)}" : "";
        if (Str(n["fill"]?["color"]) is { } fc) b.Append($" fill{fc}{(n["fill"]?["gradient"] is not null ? "(gradient)" : "")}{Bound("fill")}");
        if (Str(n["stroke"]?["color"]) is { } sc) b.Append($" stroke{sc}/{Fmt(n["stroke"]?["width"])}{Bound("stroke")}");
        if (n["radius"] is not null) b.Append($" radius{Fmt(n["radius"])}{Bound("radius")}");
        if (Str(n["layout"]) is "row" or "column")
            b.Append($" layout:{Str(n["layout"])} gap{Fmt(n["gap"])}{Bound("gap")} pad{Fmt(n["padT"])}/{Fmt(n["padR"])}/{Fmt(n["padB"])}/{Fmt(n["padL"])} justify:{Str(n["justify"]) ?? "start"} align:{Str(n["align"]) ?? "start"}");
        if (Str(n["sizeX"]) is { } sx) b.Append($" sizeX:{sx}");
        if (Str(n["sizeY"]) is { } sy) b.Append($" sizeY:{sy}");
        if (n["absolute"]?.GetValue<bool>() == true) b.Append(" absolute");
        if (t == NodeTypes.Text)
            b.Append($" \"{Clip((Str(n["text"]) ?? "").Replace('\n', ' '), 70)}\" {Fmt(n["fontSize"] ?? 16)}px{Bound("fontSize")}{(n["fontWeight"] is not null ? " weight" + Fmt(n["fontWeight"]) : "")}{(Str(n["textAlign"]) is { } ta ? " " + ta : "")}");
        if (t == NodeTypes.Image) b.Append(n["assetId"] is not null ? " (picture)" : " (no picture)");
        if (t == NodeTypes.Instance && Str(n["componentId"]) is { } cid)
        {
            b.Append($" of \"{Str(doc.Get(cid)?["name"])}\" #{cid}");
            if (n["overrides"] is JsonObject ov && ov.Count > 0) b.Append(" overrides:").Append(Clip(ov.ToJsonString(), 300));
        }
        if (Str(n["onClick"]?["to"]) is { } to) b.Append($" onClick→#{to}");
        return b.ToString();
    }

    private static JsonObject Slim(JsonObject n)
    {
        var c = (JsonObject)n.DeepClone();
        c.Remove("key");
        if (Str(c["text"]) is { Length: > 600 } t) c["text"] = t[..600] + "…";
        return c;
    }

    public static IEnumerable<JsonObject> Children(Document doc, string parent) =>
        doc.Nodes.Values.Where(n => Str(n["parent"]) == parent).OrderBy(n => Str(n["key"]), StringComparer.Ordinal);

    internal static IEnumerable<JsonObject> Subtree(Document doc, string id)
    {
        if (doc.Get(id) is not { } n) yield break;
        yield return n;
        foreach (var c in Children(doc, id)) foreach (var d in Subtree(doc, Str(c["id"])!)) yield return d;
    }

    private static JsonObject? PageOf(Document doc, JsonObject n)
    {
        for (var p = n; p != null; p = Str(p["parent"]) is { } pid ? doc.Get(pid) : null)
            if (Str(p["type"]) == NodeTypes.Page) return p;
        return null;
    }

    internal static string? Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
    private static string Fmt(JsonNode? n) => n is JsonValue v && v.TryGetValue<double>(out var d) ? d.ToString("0.##", CultureInfo.InvariantCulture) : "?";
    private static string Clip(string s, int max) => s.Length <= max ? s : s[..(max - 1)] + "…";
}

/// <summary>The assistant's answer: what it says, and the changes it proposes (operations, not yet applied).</summary>
public sealed record DesignProposal(string Reply, JsonArray Ops, int Created, int Changed, int Deleted, IReadOnlyList<string> Notes);

/// <summary>
/// Turns the assistant's edits into document operations. Edits use ids the model makes up for new layers ("ref") and say
/// where things go by sibling ("after") instead of fractional keys; this gives real ids and keys, turns edits to layers
/// inside instances into overrides, and applies each operation to a copy of the file (with the person's guard) so a
/// proposal that wouldn't apply is caught here, with the edit's number in the message.
/// </summary>
public static class DesignEdits
{
    public const int MaxEdits = 400;
    private static readonly HashSet<string> NotProps = ["id", "type", "parent", "key", "ref", "after", "action"];

    public static DesignProposal Translate(Document doc, string reply, JsonArray edits, IEditGuard? guard = null)
    {
        if (edits.Count > MaxEdits) throw new DocumentException($"That's {edits.Count} edits; at most {MaxEdits} at a time.");
        var work = Document.FromJson(doc.ToJson());
        var refs = new Dictionary<string, string>();
        var ops = new JsonArray();
        var notes = new List<string>();
        int created = 0, changed = 0, deleted = 0;
        var touched = new HashSet<string>();
        string Real(string? id)
        {
            if (string.IsNullOrWhiteSpace(id)) throw new DocumentException("An id is missing.");
            id = id.Trim().TrimStart('#');
            if (refs.TryGetValue(id, out var r)) return r;
            // "<instance ref>/<layer>": the instance part may be one made earlier in these edits.
            var slash = id.IndexOf('/');
            return slash > 0 && refs.TryGetValue(id[..slash], out var inst) ? inst + id[slash..] : id;
        }
        string Fresh() => "ai" + Convert.ToHexString(RandomNumberGenerator.GetBytes(5)).ToLowerInvariant();

        for (var i = 0; i < edits.Count; i++)
        {
            if (edits[i] is not JsonObject e) continue;
            try
            {
                var action = DesignContext.Str(e["action"]);
                JsonObject Props()
                {
                    var p = e["props"] as JsonObject ?? [];
                    var o = new JsonObject();
                    foreach (var (k, v) in p) if (!NotProps.Contains(k)) o[k] = Remap(v?.DeepClone(), refs);
                    return o;
                }
                JsonObject op;
                switch (action)
                {
                    case "create":
                    case "instance":
                    {
                        var parent = Real(DesignContext.Str(e["parent"]));
                        var id = Fresh();
                        if (DesignContext.Str(e["ref"]) is { Length: > 0 } r) refs[r.TrimStart('#')] = id;
                        var node = Props();
                        node["id"] = id;
                        node["type"] = action == "instance" ? NodeTypes.Instance : DesignContext.Str(e["type"]) ?? NodeTypes.Frame;
                        node["parent"] = parent;
                        node["key"] = KeyAt(work, parent, DesignContext.Str(e["after"]), refs);
                        if (action == "instance") node["componentId"] = Real(DesignContext.Str(e["component"]) ?? DesignContext.Str(node["componentId"]));
                        if (node["name"] is null) node["name"] = action == "instance" ? DesignContext.Str(work.Get(node["componentId"]!.ToString())?["name"]) ?? "Instance" : Cap(node["type"]!.ToString());
                        op = new JsonObject { ["op"] = "create", ["node"] = node };
                        created++;
                        break;
                    }
                    case "update":
                    {
                        var target = Real(DesignContext.Str(e["id"]));
                        var props = Props();
                        if (props.Count == 0) continue;
                        if (target.Contains('/'))
                        {
                            // A layer seen through an instance: the change is an override on the instance.
                            var slash = target.IndexOf('/');
                            var inst = target[..slash];
                            var path = target[(slash + 1)..];
                            var node = work.Get(inst) ?? throw new DocumentException($"There's no instance {inst}.");
                            var ov = (node["overrides"] as JsonObject)?.DeepClone() as JsonObject ?? [];
                            var existing = ov[path] as JsonObject ?? [];
                            foreach (var (k, v) in props) existing[k] = v?.DeepClone();
                            ov[path] = existing.DeepClone();
                            op = new JsonObject { ["op"] = "set", ["id"] = inst, ["props"] = new JsonObject { ["overrides"] = ov } };
                            if (touched.Add(inst)) changed++;
                        }
                        else
                        {
                            if (work.Get(target) is null) throw new DocumentException($"There's no layer {target}.");
                            op = new JsonObject { ["op"] = "set", ["id"] = target, ["props"] = props };
                            if (touched.Add(target)) changed++;
                        }
                        break;
                    }
                    case "move":
                    {
                        var id = Real(DesignContext.Str(e["id"]));
                        var node = work.Get(id) ?? throw new DocumentException($"There's no layer {id}.");
                        var parent = DesignContext.Str(e["parent"]) is { } p ? Real(p) : node["parent"]!.ToString();
                        op = new JsonObject { ["op"] = "move", ["id"] = id, ["parent"] = parent, ["key"] = KeyAt(work, parent, DesignContext.Str(e["after"]), refs, moving: id) };
                        if (touched.Add(id)) changed++;
                        break;
                    }
                    case "delete":
                    {
                        var id = Real(DesignContext.Str(e["id"]));
                        if (id.Contains('/')) throw new DocumentException($"{id} is inside an instance; hide it instead (update visible: false).");
                        if (work.Get(id) is null) continue;
                        op = new JsonObject { ["op"] = "delete", ["id"] = id };
                        deleted++;
                        break;
                    }
                    default:
                        throw new DocumentException($"Unknown action \"{action}\".");
                }
                work.Apply(new JsonArray(op.DeepClone()), guard);
                ops.Add(op);
            }
            catch (DocumentException ex) { throw new DocumentException($"Edit {i + 1}: {ex.Message}"); }
        }
        if (ops.Count > 0 && ops.OfType<JsonObject>().Any(o => DesignContext.Str(o["op"]) == "create" && DesignContext.Str(o["node"]?["type"]) == NodeTypes.Image && o["node"]?["assetId"] is null))
            notes.Add("New image layers are empty: add their pictures from Assets.");
        return new DesignProposal(reply, ops, created, changed, deleted, notes);
    }

    /// <summary>A key placing a layer after a sibling ("start" for first, none for last).</summary>
    private static string KeyAt(Document work, string parent, string? after, Dictionary<string, string> refs, string? moving = null)
    {
        if (work.Get(parent) is null) throw new DocumentException($"There's no parent {parent}.");
        var siblings = DesignContext.Children(work, parent).Where(n => DesignContext.Str(n["id"]) != moving).Select(n => DesignContext.Str(n["key"])!).ToList();
        if (string.IsNullOrWhiteSpace(after) || after == "end") return FractionalIndex.Between(siblings.LastOrDefault(), null);
        if (after == "start") return FractionalIndex.Between(null, siblings.FirstOrDefault());
        var a = after.TrimStart('#');
        a = refs.GetValueOrDefault(a, a);
        var node = work.Get(a);
        if (node is null || DesignContext.Str(node["parent"]) != parent) return FractionalIndex.Between(siblings.LastOrDefault(), null);
        var key = DesignContext.Str(node["key"])!;
        var next = siblings.FirstOrDefault(k => string.CompareOrdinal(k, key) > 0);
        return FractionalIndex.Between(key, next);
    }

    /// <summary>Made-up ids used as values (an instance's component, a click's target) become the real ones.</summary>
    private static JsonNode? Remap(JsonNode? v, Dictionary<string, string> refs)
    {
        switch (v)
        {
            case JsonObject o:
                foreach (var k in o.Select(kv => kv.Key).ToList())
                {
                    if (k is "to" or "componentId" && DesignContext.Str(o[k]) is { } s && refs.TryGetValue(s.TrimStart('#'), out var r)) o[k] = r;
                    else o[k] = Remap(o[k]?.DeepClone(), refs);
                }
                return o;
            case JsonArray a:
                for (var i = 0; i < a.Count; i++) a[i] = Remap(a[i]?.DeepClone(), refs);
                return a;
            default:
                return v;
        }
    }

    private static string Cap(string s) => s.Length == 0 ? s : char.ToUpperInvariant(s[0]) + s[1..];
}
