using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Atelier.Core;

/// <summary>Layer and structure types. Every node has id, type, parent and key (its place among its siblings).</summary>
public static class NodeTypes
{
    public const string Root = "root", Page = "page", Frame = "frame", Rect = "rect", Ellipse = "ellipse", Vector = "vector", Text = "text", Image = "image",
        Component = "component", Instance = "instance", Collection = "collection", Variable = "variable",
        /// <summary>A site of a multi-site file: its key (siteKey), name, default modes and token overrides. Pages name their site.</summary>
        Site = "site";

    /// <summary>Layers that are drawn on a page.</summary>
    public static readonly HashSet<string> Layers = [Frame, Rect, Ellipse, Vector, Text, Image, Component, Instance];
    /// <summary>Layers that can hold other layers.</summary>
    public static readonly HashSet<string> Containers = [Page, Frame, Component];

    public static bool CanContain(string parentType, string childType) => childType switch
    {
        Page or Collection or Site => parentType == Root,
        Variable => parentType == Collection,
        _ => Layers.Contains(childType) && Containers.Contains(parentType),
    };
}

/// <summary>Checks each operation of a batch before and after it's applied (throw a DocumentException to refuse the batch).</summary>
public interface IEditGuard
{
    void Before(Document doc, JsonObject op);
    void After(Document doc, JsonObject op);
}

/// <summary>Thrown when an edit isn't valid (the whole batch is then refused, and nothing in it is applied).</summary>
public sealed class DocumentException(string message) : Exception(message);

/// <summary>
/// A design file: a flat map of nodes (each with a parent and a fractional-index key), so edits are small operations on
/// single nodes. The server holds the authoritative copy and applies everyone's edits in one order; for any property the
/// latest edit wins.
/// </summary>
public sealed partial class Document
{
    public const string RootId = "root";
    public const int MaxNodes = 100_000, MaxOpsPerBatch = 2_000, MaxPropBytes = 256 * 1024;
    private static readonly HashSet<string> Reserved = ["id", "type", "parent", "key"];

    public Dictionary<string, JsonObject> Nodes { get; } = new(StringComparer.Ordinal);
    public long Version { get; set; }

    public static Document CreateNew(string name)
    {
        var d = new Document();
        d.Nodes[RootId] = new JsonObject { ["id"] = RootId, ["type"] = NodeTypes.Root, ["name"] = name };
        d.Nodes["page-1"] = new JsonObject { ["id"] = "page-1", ["type"] = NodeTypes.Page, ["parent"] = RootId, ["key"] = "V", ["name"] = "Page 1" };
        return d;
    }

    public JsonObject? Get(string id) => Nodes.TryGetValue(id, out var n) ? n : null;
    public static string TypeOf(JsonObject n) => n["type"]?.GetValue<string>() ?? "";
    public static string? ParentOf(JsonObject n) => n["parent"]?.GetValue<string>();

    public IEnumerable<JsonObject> ChildrenOf(string id) =>
        Nodes.Values.Where(n => ParentOf(n) == id).OrderBy(n => n["key"]?.GetValue<string>(), StringComparer.Ordinal);

    public bool IsAncestor(string ancestor, string id)
    {
        for (var cur = Get(id); cur != null && ParentOf(cur) is { } p; cur = Get(p))
            if (p == ancestor) return true;
        return false;
    }

    // ------------------------------------------------------------------------------------------------ apply
    /// <summary>
    /// Applies a batch of operations, all or nothing. Operations:
    /// {"op":"create","node":{id,type,parent,key,...}}, {"op":"set","id","props":{name: value | null}},
    /// {"op":"move","id","parent","key"}, {"op":"delete","id"} (with everything inside it).
    /// </summary>
    public void Apply(JsonArray ops, IEditGuard? guard = null)
    {
        if (ops.Count == 0) return;
        if (ops.Count > MaxOpsPerBatch) throw new DocumentException($"At most {MaxOpsPerBatch} operations at a time.");
        var undo = new List<Action>();
        try
        {
            foreach (var op in ops)
            {
                if (op is not JsonObject o) throw new DocumentException("An operation must be an object.");
                guard?.Before(this, o);
                ApplyOne(o, undo);
                guard?.After(this, o);
            }
            Version++;
        }
        catch
        {
            for (var i = undo.Count - 1; i >= 0; i--) undo[i]();
            throw;
        }
    }

    private void ApplyOne(JsonObject op, List<Action> undo)
    {
        switch (op["op"]?.GetValue<string>())
        {
            case "create":
            {
                if (op["node"] is not JsonObject src) throw new DocumentException("create needs a node.");
                var node = (JsonObject)src.DeepClone();
                var id = Id(node["id"]);
                if (Nodes.ContainsKey(id)) throw new DocumentException($"There's already a node {id}.");
                if (Nodes.Count >= MaxNodes) throw new DocumentException("The file is too big.");
                var type = node["type"]?.GetValue<string>() ?? "";
                var parent = Get(Id(node["parent"])) ?? throw new DocumentException($"The parent of {id} doesn't exist.");
                if (!NodeTypes.CanContain(TypeOf(parent), type)) throw new DocumentException($"A {type} can't go in a {TypeOf(parent)}.");
                Key(node["key"]);
                CheckProps(node, creating: true);
                if (type == NodeTypes.Instance) CheckInstance(id, node["componentId"]?.GetValue<string>(), ParentOf(node)!);
                Nodes[id] = node;
                undo.Add(() => Nodes.Remove(id));
                break;
            }
            case "set":
            {
                var id = Id(op["id"]);
                var node = Get(id) ?? throw new DocumentException($"There's no node {id}.");
                if (op["props"] is not JsonObject props) throw new DocumentException("set needs props.");
                CheckProps(props, creating: false);
                if (TypeOf(node) == NodeTypes.Instance && props.ContainsKey("componentId"))
                    CheckInstance(id, props["componentId"]?.GetValue<string>(), ParentOf(node)!);
                var before = new Dictionary<string, JsonNode?>();
                foreach (var (k, v) in props)
                {
                    before[k] = node[k]?.DeepClone();
                    if (v is null) node.Remove(k); else node[k] = v.DeepClone();
                }
                undo.Add(() =>
                {
                    foreach (var (k, v) in before)
                        if (v is null) node.Remove(k); else node[k] = v;
                });
                break;
            }
            case "move":
            {
                var id = Id(op["id"]);
                var node = Get(id) ?? throw new DocumentException($"There's no node {id}.");
                if (id == RootId) throw new DocumentException("The root can't move.");
                var parentId = Id(op["parent"]);
                var parent = Get(parentId) ?? throw new DocumentException($"There's no node {parentId}.");
                if (parentId == id || IsAncestor(id, parentId)) throw new DocumentException("A layer can't go inside itself.");
                if (!NodeTypes.CanContain(TypeOf(parent), TypeOf(node))) throw new DocumentException($"A {TypeOf(node)} can't go in a {TypeOf(parent)}.");
                var key = Key(op["key"]);
                if (TypeOf(node) == NodeTypes.Instance) CheckInstance(id, node["componentId"]?.GetValue<string>(), parentId);
                foreach (var inst in Descendants(id).Where(n => TypeOf(n) == NodeTypes.Instance))
                    CheckInstance(Id(inst["id"]), inst["componentId"]?.GetValue<string>(), ParentOf(inst)!, newParentOfMoved: (id, parentId));
                var (oldParent, oldKey) = (node["parent"]!.GetValue<string>(), node["key"]!.GetValue<string>());
                node["parent"] = parentId;
                node["key"] = key;
                undo.Add(() => { node["parent"] = oldParent; node["key"] = oldKey; });
                break;
            }
            case "delete":
            {
                var id = Id(op["id"]);
                if (id == RootId) throw new DocumentException("The root can't be deleted.");
                if (Get(id) is not { } node) break;   // already gone (someone else deleted it): nothing to do
                if (TypeOf(node) == NodeTypes.Page && Nodes.Values.Count(n => TypeOf(n) == NodeTypes.Page) == 1)
                    throw new DocumentException("A file keeps at least one page.");
                var removed = Descendants(id).Prepend(node).ToList();
                foreach (var n in removed) Nodes.Remove(Id(n["id"]));
                undo.Add(() => { foreach (var n in removed) Nodes[Id(n["id"])] = n; });
                break;
            }
            default:
                throw new DocumentException($"Unknown operation {op["op"]}.");
        }
    }

    public IEnumerable<JsonObject> Descendants(string id)
    {
        var stack = new Stack<string>([id]);
        var byParent = Nodes.Values.Where(n => ParentOf(n) != null).ToLookup(n => ParentOf(n)!);
        while (stack.Count > 0)
            foreach (var c in byParent[stack.Pop()])
            {
                yield return c;
                stack.Push(Id(c["id"]));
            }
    }

    /// <summary>An instance can't sit inside the component it shows (directly or through its ancestors): it would draw itself forever.</summary>
    private void CheckInstance(string id, string? componentId, string parentId, (string Moved, string NewParent)? newParentOfMoved = null)
    {
        if (componentId is null || Get(componentId) is not { } comp || TypeOf(comp) != NodeTypes.Component)
            throw new DocumentException("An instance needs an existing component.");
        for (var cur = parentId; cur != null;)
        {
            if (cur == componentId) throw new DocumentException("An instance can't go inside its own component.");
            var n = Get(cur);
            cur = n is null ? null : newParentOfMoved is { } m && cur == m.Moved ? m.NewParent : ParentOf(n);
        }
    }

    private static void CheckProps(JsonObject props, bool creating)
    {
        foreach (var (k, v) in props)
        {
            if (k.Length is 0 or > 64) throw new DocumentException("A property name is 1–64 characters.");
            if (!creating && Reserved.Contains(k)) throw new DocumentException($"{k} can't be set (use move).");
            if (v != null && v.ToJsonString().Length > MaxPropBytes) throw new DocumentException($"{k} is too big.");
            // A vector's outline: SVG path data only (drawn by the editor and put into published markup as is).
            if (k == "path" && v != null && (v is not JsonValue pv || !pv.TryGetValue<string>(out var d) || !PathPattern().IsMatch(d)))
                throw new DocumentException("A vector's path is SVG path data (commands, numbers, spaces and commas).");
            if (k == "runs") CheckRuns(v);
            if (k == "onClick") CheckInteraction(v);
            if (k == "motion") CheckMotion(v);
            // An instance can give a vector inside it another outline: the same rule applies to that override.
            if (k == "overrides" && v is JsonObject ov)
                foreach (var (_, o) in ov)
                {
                    if (o is JsonObject oo && oo["path"] is { } op && (op is not JsonValue opv || !opv.TryGetValue<string>(out var od) || !PathPattern().IsMatch(od)))
                        throw new DocumentException("A vector's path is SVG path data (commands, numbers, spaces and commas).");
                    if (o is JsonObject or2 && or2.ContainsKey("runs")) CheckRuns(or2["runs"]);
                    if (o is JsonObject oc && oc.ContainsKey("onClick")) CheckInteraction(oc["onClick"]);
                    if (o is JsonObject om && om.ContainsKey("motion")) CheckMotion(om["motion"]);
                }
        }
    }

    private static readonly string[] RunKeys = ["start", "end", "fontWeight", "italic", "underline", "strike", "color", "href"];

    /// <summary>
    /// Mixed text styles: up to 500 runs of whole-number offsets, each with a weight, slant, decoration, colour (#rrggbb[aa])
    /// or link (web, mail or phone address, or a path on the site) — the same rule as checkRuns in the editor. Colours and
    /// links reach published markup, so nothing else gets in.
    /// </summary>
    private static void CheckRuns(JsonNode? v)
    {
        if (v is null) return;
        if (v is not JsonArray a || a.Count > 500) throw new DocumentException("Text styles are a list of up to 500 runs.");
        foreach (var r in a)
        {
            if (r is not JsonObject o) throw new DocumentException("A text style run is an object.");
            // Numbers read from their JSON text, whether they came from a client or were made here as ints.
            int? Int(string k) => o[k] is JsonValue jv && jv.GetValueKind() == JsonValueKind.Number && double.TryParse(jv.ToJsonString(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d) && d == Math.Floor(d) && Math.Abs(d) < 1e9 ? (int)d : null;
            if (Int("start") is not { } s || Int("end") is not { } e || s < 0 || e <= s) throw new DocumentException("A text style run has a start before its end.");
            foreach (var (k, _) in o) if (!RunKeys.Contains(k)) throw new DocumentException($"A text style run can't have {k}.");
            if (o.ContainsKey("fontWeight") && Int("fontWeight") is not (>= 100 and <= 900)) throw new DocumentException("A run's weight is 100–900.");
            foreach (var k in new[] { "italic", "underline", "strike" })
                if (o.ContainsKey(k) && (o[k] is not JsonValue b || !b.TryGetValue<bool>(out _))) throw new DocumentException($"A run's {k} is true or false.");
            if (o.ContainsKey("color") && (o["color"] is not JsonValue c || !c.TryGetValue<string>(out var cs) || !ColorPattern().IsMatch(cs))) throw new DocumentException("A run's colour is #rrggbb or #rrggbbaa.");
            if (o.ContainsKey("href") && (o["href"] is not JsonValue h || !h.TryGetValue<string>(out var hs) || !HrefPattern().IsMatch(hs))) throw new DocumentException("A run's link is a web or mail address, a phone number, or a path on the site.");
        }
    }

    private static readonly Dictionary<string, (double Min, double Max)> MotionRanges = new()
    {
        ["opacity"] = (0, 1), ["x"] = (-2000, 2000), ["y"] = (-2000, 2000), ["scale"] = (0, 4), ["rotate"] = (-720, 720),
        ["blur"] = (0, 100), ["duration"] = (0, 10000), ["delay"] = (0, 10000),
    };

    /// <summary>
    /// Motion on published pages (checkMotion in the editor): appear {on load|view|repeat, pose numbers, duration, delay, ease},
    /// hover and press {pose numbers without blur, duration}. Names and numbers only: it becomes a data-motion attribute.
    /// </summary>
    private static void CheckMotion(JsonNode? v)
    {
        if (v is null) return;
        if (v is not JsonObject o) throw new DocumentException("Motion is an object.");
        static double? Number(JsonNode? x) =>
            x is JsonValue nv && nv.GetValueKind() == JsonValueKind.Number && double.TryParse(nv.ToJsonString(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d) ? d : null;
        // An empty setting may come as null (checkMotion in the editor skips those too): drop it rather than refuse the edit.
        static void DropNulls(JsonObject j) { foreach (var k in j.Where(x => x.Value is null).Select(x => x.Key).ToList()) j.Remove(k); }
        DropNulls(o);
        void Pose(JsonNode? p, string what)
        {
            if (p is null) return;
            if (p is not JsonObject po) throw new DocumentException($"{what} is an object.");
            DropNulls(po);
            foreach (var (k, x) in po)
            {
                if (!MotionRanges.TryGetValue(k, out var r) || k is "duration" or "delay") throw new DocumentException($"{what} can't have {k}.");
                if (Number(x) is not { } d || d < r.Min || d > r.Max) throw new DocumentException($"Motion's {k} is a number from {r.Min} to {r.Max}.");
            }
        }
        foreach (var (part, val) in o)
        {
            if (part is not ("appear" or "hover" or "press" or "scroll" or "stagger")) throw new DocumentException($"Motion can't have {part}.");
            if (val is null) continue;
            if (part == "stagger")
            {
                if (Number(val) is not (>= 0 and <= 2000)) throw new DocumentException("A stagger is 0 to 2000 ms.");
                continue;
            }
            if (val is not JsonObject g) throw new DocumentException($"Motion's {part} is an object.");
            DropNulls(g);
            if (part == "scroll")
            {
                foreach (var (k, _) in g) if (k is not ("from" or "to")) throw new DocumentException($"A scroll effect can't have {k}.");
                Pose(g["from"], "A scroll effect's start");
                Pose(g["to"], "A scroll effect's end");
                continue;
            }
            foreach (var (k, x) in g)
            {
                if (part == "appear" && k == "on")
                {
                    if (x is not JsonValue ov || !ov.TryGetValue<string>(out var on) || on is not ("load" or "view" or "repeat")) throw new DocumentException("An appear effect plays on load, view or repeat.");
                    continue;
                }
                if (k == "ease")
                {
                    var ok = x is JsonValue ev && ev.TryGetValue<string>(out var e) && (part == "appear" ? e is "out" or "in" or "inout" or "linear" or "spring" : e is "out" or "spring");
                    if (!ok) throw new DocumentException(part == "appear" ? "An easing is out, in, inout, linear or spring." : "An easing here is out or spring.");
                    continue;
                }
                if (!MotionRanges.TryGetValue(k, out var r) || (part != "appear" && k is "blur" or "delay")) throw new DocumentException($"Motion's {part} can't have {k}.");
                if (Number(x) is not { } d || d < r.Min || d > r.Max) throw new DocumentException($"Motion's {k} is a number from {r.Min} to {r.Max}.");
            }
            if (part == "appear" && g["on"] is null) throw new DocumentException("An appear effect says when it plays.");
        }
    }

    /// <summary>A prototype click: a web address to open must be http(s), mail or phone; a backdrop is a colour.</summary>
    private static void CheckInteraction(JsonNode? v)
    {
        if (v is null) return;
        if (v is not JsonObject o) throw new DocumentException("onClick is an object.");
        if (o["url"] is { } u && (u is not JsonValue uv || !uv.TryGetValue<string>(out var us) || !LinkPattern().IsMatch(us))) throw new DocumentException("A prototype link opens a web or mail address or a phone number.");
        if (o["backdrop"] is { } bd && (bd is not JsonValue bv || !bv.TryGetValue<string>(out var bs) || !ColorPattern().IsMatch(bs))) throw new DocumentException("An overlay's backdrop is #rrggbb or #rrggbbaa.");
    }

    /// <summary>True for a link a text run may carry (see <see cref="CheckRuns"/>).</summary>
    public static bool IsRunLink(string href) => HrefPattern().IsMatch(href);
    /// <summary>True for a web address a prototype may open.</summary>
    public static bool IsPrototypeLink(string url) => LinkPattern().IsMatch(url);

    [GeneratedRegex("^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$")] private static partial Regex ColorPattern();
    [GeneratedRegex(@"^(https?://[^\s""'<>\\]{1,1990}|mailto:[^\s""'<>\\]{1,200}|tel:[0-9+() .-]{1,40}|/[^\s""'<>\\]{0,1990}|#[A-Za-z0-9_-]{0,100})$")] private static partial Regex HrefPattern();
    [GeneratedRegex(@"^(https?://[^\s""'<>\\]{1,1990}|mailto:[^\s""'<>\\]{1,200}|tel:[0-9+() .-]{1,40})$")] private static partial Regex LinkPattern();
    [GeneratedRegex("^[A-Za-z0-9:_-]{1,64}$")] private static partial Regex IdPattern();
    [GeneratedRegex(@"^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]*$")] public static partial Regex PathPattern();
    [GeneratedRegex("^[0-9A-Za-z]{1,200}$")] private static partial Regex KeyPattern();

    private static string Id(JsonNode? v) =>
        v is JsonValue j && j.TryGetValue<string>(out var s) && IdPattern().IsMatch(s) ? s : throw new DocumentException("An ID is 1–64 letters, digits, : _ or -.");
    private static string Key(JsonNode? v) =>
        v is JsonValue j && j.TryGetValue<string>(out var s) && KeyPattern().IsMatch(s) ? s : throw new DocumentException("A key is letters and digits.");

    // ------------------------------------------------------------------------------------------------ JSON
    public string ToJson() => new JsonObject { ["version"] = Version, ["nodes"] = new JsonArray(Nodes.Values.Select(n => (JsonNode)n.DeepClone()).ToArray()) }.ToJsonString();

    public JsonObject ToJsonObject() => new() { ["version"] = Version, ["nodes"] = new JsonArray(Nodes.Values.Select(n => (JsonNode)n.DeepClone()).ToArray()) };

    public static Document FromJson(string json)
    {
        var o = JsonNode.Parse(json) as JsonObject ?? throw new DocumentException("Not a document.");
        var d = new Document { Version = o["version"]?.GetValue<long>() ?? 0 };
        foreach (var n in (o["nodes"] as JsonArray) ?? []) if (n is JsonObject node) d.Nodes[node["id"]!.GetValue<string>()] = node;
        if (!d.Nodes.ContainsKey(RootId)) throw new DocumentException("The document has no root.");
        return d;
    }

    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
}

/// <summary>
/// Fractional indexing: keys that sort between two others ("V" &lt; "VV" &lt; "W"; generated keys never end in "0"), so a layer can move between two
/// siblings without renumbering them, and two people inserting at once never clash on positions. Digits are base 62.
/// </summary>
public static class FractionalIndex
{
    private const string Digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

    /// <summary>A key after <paramref name="a"/> and before <paramref name="b"/> (either may be null for the ends).</summary>
    public static string Between(string? a, string? b)
    {
        if (a != null && b != null && string.CompareOrdinal(a, b) >= 0) throw new ArgumentException($"{a} isn't before {b}.");
        var lo = a ?? "";
        var hi = b;
        var sb = new System.Text.StringBuilder();
        for (var i = 0; ; i++)
        {
            var l = i < lo.Length ? Digits.IndexOf(lo[i]) : 0;
            var h = hi is null ? Digits.Length : i < hi.Length ? Digits.IndexOf(hi[i]) : Digits.Length;
            if (h - l > 1)
            {
                sb.Append(Digits[(l + h) / 2]);
                return sb.ToString();
            }
            sb.Append(Digits[l]);
            if (hi != null && h > l) hi = null;   // from here on, anything above lo's remainder stays below hi
        }
    }
}
