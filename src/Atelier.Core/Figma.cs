using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Atelier.Core;

/// <summary>Figma file links: https://www.figma.com/design/KEY/Name?node-id=… (also /file/ and /proto/), or the key alone.</summary>
public static partial class FigmaLinks
{
    [GeneratedRegex(@"figma\.com/(?:design|file|proto)/([A-Za-z0-9]{10,64})", RegexOptions.IgnoreCase)]
    private static partial Regex UrlRe();
    [GeneratedRegex(@"^[A-Za-z0-9]{10,64}$")]
    private static partial Regex KeyRe();

    public static string? KeyOf(string? input)
    {
        var s = (input ?? "").Trim();
        if (KeyRe().IsMatch(s)) return s;
        var m = UrlRe().Match(s);
        return m.Success ? m.Groups[1].Value : null;
    }

    public static string FileUrl(string key) => $"https://www.figma.com/design/{key}/";
    public static string NodeUrl(string key, string nodeId) => $"https://www.figma.com/design/{key}/?node-id={Uri.EscapeDataString(nodeId.Replace(':', '-'))}";
}

/// <summary>
/// What a Figma file becomes: Atelier nodes (parents before children, instances last so their components exist), and the
/// pictures to fetch: layers Figma renders for us (rotated or masked layers, vectors it can't draw exactly, gradients) and image fills.
/// </summary>
public sealed class FigmaConversion
{
    public List<JsonObject> Nodes { get; } = [];
    public List<string> Warnings { get; } = [];
    /// <summary>Atelier image node → the Figma node to render as a picture.</summary>
    public Dictionary<string, string> Renders { get; } = [];
    /// <summary>Atelier image node → the Figma image fill (imageRef) it shows.</summary>
    public Dictionary<string, string> ImageFills { get; } = [];
    /// <summary>Image fills changed on an instance: (instance, override path, imageRef).</summary>
    public List<(string Instance, string Path, string ImageRef)> ImageOverrides { get; } = [];
    public string Name { get; set; } = "";
    public string Version { get; set; } = "";
    public string LastModified { get; set; } = "";
}

/// <summary>
/// Turns Figma's file JSON (GET /v1/files/:key) and, when available, its variables (GET /v1/files/:key/variables/local) into
/// Atelier nodes. Every node keeps its Figma id (figmaId) and gets a stable Atelier id from it, so importing again updates
/// the same nodes. Pages, frames, groups and sections, auto layout, rectangles and ellipses, text, image fills, components,
/// component sets (as variant sets), instances (with text, colour, visibility and image overrides), variables with modes and
/// their bindings, and click-to-navigate prototype links come across. Vector layers (paths, boolean groups, stars, polygons,
/// lines, arcs) become editable vectors from the outlines Figma sends with geometry=paths; what Atelier can't draw (rotated or
/// masked layers, several or non-solid paints on a vector) is rendered by Figma as a picture (a fixed image).
/// </summary>
public sealed class FigmaConverter
{
    private static readonly HashSet<string> Rendered = ["VECTOR", "LINE", "STAR", "REGULAR_POLYGON", "BOOLEAN_OPERATION", "WASHI_TAPE", "HIGHLIGHT", "STAMP"];
    private static readonly HashSet<string> Containers = ["FRAME", "GROUP", "SECTION", "COMPONENT", "COMPONENT_SET", "INSTANCE"];
    /// <summary>Properties an instance can override (compared with its component's layer).</summary>
    private static readonly string[] OverrideProps = ["text", "fill", "stroke", "visible", "opacity", "fontSize", "fontWeight", "fontFamily", "italic", "radius"];

    private readonly FigmaConversion _out = new();
    private readonly HashSet<string> _localComponents = [];
    private readonly Dictionary<string, JsonObject> _visual = [];   // Figma id → converted props (for overrides)
    private readonly Dictionary<string, string> _varIds = [];       // Figma variable id → Atelier id
    private readonly Dictionary<string, string> _collectionIds = [];
    private readonly Dictionary<string, string> _modeIds = [];
    private readonly Dictionary<string, string> _lastKey = [];
    private readonly List<(JsonObject F, string Parent, double Px, double Py)> _instances = [];
    private readonly HashSet<string> _outlined = [];                // Figma ids of vectors drawn from their stroke outline
    private readonly HashSet<string> _warned = [];

    public static string Id(string figmaId)
    {
        var s = "fg-" + Regex.Replace(figmaId, "[^A-Za-z0-9:_-]", "_");
        return s.Length <= 64 ? s : "fg-" + System.Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(figmaId)))[..32].ToLowerInvariant();
    }

    private string NextKey(string parent)
    {
        var k = FractionalIndex.Between(_lastKey.GetValueOrDefault(parent), null);
        _lastKey[parent] = k;
        return k;
    }

    private void Warn(string kind, string text)
    {
        if (_warned.Add(kind)) _out.Warnings.Add(text);
    }

    /// <param name="kept">
    /// When <paramref name="variables"/> is null on an update: the file's current collections and variables (those with a figmaId).
    /// They're carried over unchanged and layers bind to them as before, so an update without variables doesn't remove them.
    /// </param>
    public FigmaConversion Convert(JsonObject file, JsonObject? variables, IReadOnlyList<JsonObject>? kept = null)
    {
        _out.Name = file["name"]?.ToString() ?? "Figma file";
        _out.Version = file["version"]?.ToString() ?? "";
        _out.LastModified = file["lastModified"]?.ToString() ?? "";
        var document = file["document"] as JsonObject ?? throw new ArgumentException("That isn't a Figma file (no document).");

        // Which components live in this file (instances of other files' components are kept as plain layers).
        void Find(JsonObject n)
        {
            if (Str(n["type"]) == "COMPONENT" && Str(n["id"]) is { } cid) _localComponents.Add(cid);
            foreach (var c in Kids(n)) Find(c);
        }
        Find(document);

        if (variables is null && kept is { Count: > 0 }) Keep(kept); else Variables(variables);
        foreach (var canvas in Kids(document).Where(c => Str(c["type"]) == "CANVAS"))
        {
            var pageId = Id(Str(canvas["id"])!);
            var page = new JsonObject { ["id"] = pageId, ["type"] = "page", ["parent"] = "root", ["key"] = NextKey("root"), ["name"] = Str(canvas["name"]) ?? "Page", ["figmaId"] = Str(canvas["id"]) };
            if (Paint(canvas["backgroundColor"], 1) is { } bg) page["fill"] = bg;
            if (canvas["flowStartingPoints"] is JsonArray { Count: > 0 } flows && Str(flows[0]?["nodeId"]) is { } start) page["startFrame"] = Id(start);
            _out.Nodes.Insert(_out.Nodes.Count(n => Str(n["parent"]) == "root" && Str(n["type"]) == "page"), page);
            foreach (var c in Kids(canvas)) Layer(c, pageId, 0, 0, null);
        }
        foreach (var (f, parent, px, py) in _instances) Instance(f, parent, px, py);

        // Prototype links and start frames only to layers that came across.
        var ids = _out.Nodes.Select(n => Str(n["id"])).ToHashSet();
        foreach (var n in _out.Nodes)
        {
            if (n["onClick"] is JsonObject oc && Str(oc["action"]) is null or "overlay" && !ids.Contains(Str(oc["to"]) ?? "")) n.Remove("onClick");
            // An overlay sits where its frame says and closes as it says (Figma keeps that on the overlay's frame).
            else if (n["onClick"] is JsonObject ov && Str(ov["action"]) == "overlay" && _overlays.TryGetValue(Str(ov["to"])!, out var how))
                foreach (var (k, v) in how) ov[k] = v?.DeepClone();
            if (Str(n["startFrame"]) is { } sf && !ids.Contains(sf)) n.Remove("startFrame");
        }
        return _out;
    }

    // ------------------------------------------------------------------------------------------------ variables
    private void Variables(JsonObject? body)
    {
        var meta = body?["meta"] as JsonObject;
        if (meta?["variableCollections"] is not JsonObject cols || meta["variables"] is not JsonObject vars) return;
        foreach (var (cid, c) in cols)
        {
            if (c is not JsonObject col) continue;
            var id = Id(cid);
            _collectionIds[cid] = id;
            var modes = new JsonArray();
            foreach (var m in (col["modes"] as JsonArray) ?? [])
            {
                var mid = "m" + Regex.Replace(Str(m?["modeId"]) ?? "", "[^A-Za-z0-9:_-]", "_");
                _modeIds[$"{cid}|{Str(m?["modeId"])}"] = mid;
                modes.Add(new JsonObject { ["id"] = mid, ["name"] = Str(m?["name"]) ?? "Mode" });
            }
            // The default mode first: it's what a page uses unless it picks another.
            var def = Str(col["defaultModeId"]);
            var ordered = new JsonArray(modes.OrderBy(m => Str(m?["id"]) == _modeIds.GetValueOrDefault($"{cid}|{def}") ? 0 : 1).Select(m => m!.DeepClone()).ToArray());
            _out.Nodes.Add(new JsonObject { ["id"] = id, ["type"] = "collection", ["parent"] = "root", ["key"] = NextKey("root"), ["name"] = Str(col["name"]) ?? "Variables", ["modeList"] = ordered, ["figmaId"] = cid });
        }
        var skipped = 0;
        foreach (var (vid, v) in vars)
        {
            if (v is not JsonObject variable || Str(variable["variableCollectionId"]) is not { } cid || !_collectionIds.TryGetValue(cid, out var colId)) continue;
            var kind = Str(variable["resolvedType"]) switch { "COLOR" => "color", "FLOAT" => "number", "STRING" => "string", _ => null };
            if (kind is null) { skipped++; continue; }
            var values = new JsonObject();
            foreach (var (mode, val) in (variable["valuesByMode"] as JsonObject) ?? [])
                if (_modeIds.TryGetValue($"{cid}|{mode}", out var mid) && Resolve(vars, val, mode, 0) is { } r)
                    values[mid] = kind == "color" ? Color(r) : r.DeepClone();
            var id = Id(vid);
            _varIds[vid] = id;
            _out.Nodes.Add(new JsonObject { ["id"] = id, ["type"] = "variable", ["parent"] = colId, ["key"] = NextKey(colId), ["name"] = Str(variable["name"]) ?? vid, ["kind"] = kind, ["values"] = values, ["figmaId"] = vid });
        }
        if (skipped > 0) _out.Warnings.Add($"{skipped} true/false variable(s) were left out: Atelier variables are colours, numbers and text.");
    }

    private void Keep(IReadOnlyList<JsonObject> kept)
    {
        foreach (var c in kept.Where(n => Str(n["type"]) == "collection" && Str(n["parent"]) == "root" && Str(n["figmaId"]) is not null).OrderBy(n => Str(n["key"]), StringComparer.Ordinal))
        {
            var cid = Str(c["figmaId"])!;
            var id = Str(c["id"])!;
            _collectionIds[cid] = id;
            foreach (var m in (c["modeList"] as JsonArray) ?? [])
                if (Str(m?["id"]) is { } mid && mid.StartsWith('m')) _modeIds[$"{cid}|{mid[1..]}"] = mid;
            _out.Nodes.Add((JsonObject)c.DeepClone());
            if (string.CompareOrdinal(Str(c["key"]), _lastKey.GetValueOrDefault("root")) > 0) _lastKey["root"] = Str(c["key"])!;
        }
        var cols = _collectionIds.Values.ToHashSet();
        foreach (var v in kept.Where(n => Str(n["type"]) == "variable" && Str(n["figmaId"]) is not null && cols.Contains(Str(n["parent"]) ?? "")))
        {
            _varIds[Str(v["figmaId"])!] = Str(v["id"])!;
            _out.Nodes.Add((JsonObject)v.DeepClone());
        }
    }

    /// <summary>A variable's value in a mode, following aliases to other variables (their own default mode if the mode isn't theirs).</summary>
    private static JsonNode? Resolve(JsonObject vars, JsonNode? val, string mode, int depth)
    {
        if (depth > 10) return null;
        if (val is JsonObject o && Str(o["type"]) == "VARIABLE_ALIAS")
        {
            if (Str(o["id"]) is not { } target || vars[target] is not JsonObject tv || tv["valuesByMode"] is not JsonObject byMode) return null;
            var next = byMode[mode] ?? byMode.FirstOrDefault().Value;
            return Resolve(vars, next, mode, depth + 1);
        }
        return val;
    }

    // ------------------------------------------------------------------------------------------------ layers
    /// <param name="px">The parent's absolute position (layers are placed relative to it).</param>
    /// <param name="componentSet">The set's name, for components inside a component set.</param>
    private void Layer(JsonObject f, string parent, double px, double py, string? componentSet)
    {
        var type = Str(f["type"]) ?? "";
        var fid = Str(f["id"]);
        if (fid is null) return;
        var id = Id(fid);
        var box = Box(f);

        if (type == "INSTANCE" && Str(f["componentId"]) is { } compId && _localComponents.Contains(compId))
        {
            _instances.Add((f, parent, px, py));
            _ = NextKey(parent);
            _lastKey[parent + "#" + fid] = _lastKey[parent];   // its place among its siblings
            return;
        }
        if (type == "INSTANCE") Warn("remote", "Instances of components from other Figma files came across as plain layers (their components aren't in this file).");

        var render = Rendered.Contains(type) || Rotated(f) || HasMask(f) && !MasksEditable(f)
            || type is "RECTANGLE" or "ELLIPSE" && (Visible(f["fills"]).Count(p => Str(p["type"]) is not ("SOLID" or "IMAGE" or "GRADIENT_LINEAR" or "GRADIENT_RADIAL")) > 0 || Visible(f["fills"]).Count() > 1 || EllipseArc(f));
        if (type is "COMPONENT" or "COMPONENT_SET") render = false;   // components stay editable (instances refer to them)

        var node = new JsonObject { ["id"] = id, ["parent"] = parent, ["key"] = NextKey(parent), ["name"] = Str(f["name"]) ?? type.ToLowerInvariant(), ["figmaId"] = fid };
        // A mask whose outline does the masking: it stays a shape that clips the layers above it (see MasksEditable).
        if (f["isMask"]?.GetValue<bool>() == true) node["mask"] = true;
        // Vector-like layers Atelier can draw itself become vectors (their own outline, editable), not pictures.
        // Rotated ones too: their outline is turned by the layer's own transform (a rotated parent is a picture, so it's the
        // only rotation there is); rotated rectangles and ellipses with plain paints go the same way.
        if (render && (VectorTypes.Contains(type) || type is "ELLIPSE" || type is "RECTANGLE" && Rotated(f)) && !HasMask(f)
            && (!Rotated(f) || Turn(f) is not null) && VectorGeometry(f, Rotated(f) ? Turn(f) : null) is { } geo)
        {
            node["type"] = "vector";
            node["path"] = geo.Path;
            node["vw"] = Math.Max(geo.W, 0.01);
            node["vh"] = Math.Max(geo.H, 0.01);
            node["x"] = R(box.X + geo.X - px);
            node["y"] = R(box.Y + geo.Y - py);
            node["w"] = R(Math.Max(geo.W, 0.01));
            node["h"] = R(Math.Max(geo.H, 0.01));
            if (geo.EvenOdd) node["fillRule"] = "evenodd";
            Common(node, f, image: false);
            VectorLook(node, f, geo.Outline);
            if (geo.Outline) _outlined.Add(fid);
            _out.Nodes.Add(node);
            _visual[fid] = Visual(node);
            return;
        }
        if (render)
        {
            var rb = Box(f, "absoluteRenderBounds") ?? box;
            node["type"] = "image";
            Place(node, rb, px, py);
            node["fit"] = "fill";
            node["cmsType"] = "none";   // a picture of a shape or icon: stays as designed
            // The picture already has its fills, strokes and effects: only visibility, layout and links come across.
            if (f["visible"]?.GetValue<bool>() == false) node["visible"] = false;
            if (f["locked"]?.GetValue<bool>() == true) node["locked"] = true;
            Sizing(node, f);
            Interaction(node, f);
            _out.Renders[id] = fid;
            _out.Nodes.Add(node);
            _visual[fid] = Visual(node);
            return;
        }

        var fills = Visible(f["fills"]).ToList();
        var imageFill = fills.FirstOrDefault(p => Str(p["type"]) == "IMAGE");
        switch (type)
        {
            case "TEXT":
                node["type"] = "text";
                Text(node, f);
                break;
            case "RECTANGLE" when imageFill != null:
                node["type"] = "image";
                node["fit"] = Str(imageFill["scaleMode"]) == "FIT" ? "fit" : "fill";
                if (Str(imageFill["imageRef"]) is { } rref) _out.ImageFills[id] = rref;
                break;
            case "RECTANGLE":
                node["type"] = "rect";
                break;
            case "ELLIPSE":
                node["type"] = "ellipse";
                break;
            case "COMPONENT":
                node["type"] = "component";
                if (Str(f["description"]) is { Length: > 0 } d) node["description"] = d;
                if (componentSet != null)
                {
                    var variant = VariantName(Str(f["name"]) ?? "");
                    node["name"] = $"{componentSet} / {variant}";
                    node["variantSet"] = componentSet;
                    node["variantName"] = variant;
                }
                break;
            default:
                if (!Containers.Contains(type))
                {
                    Warn("type:" + type, $"Layers of type {type} were left out.");
                    return;
                }
                node["type"] = "frame";
                break;
        }
        Place(node, box, px, py);
        Common(node, f, image: Str(node["type"]) == "image");
        if (Str(node["type"]) is "frame" or "component") AutoLayout(node, f);
        _out.Nodes.Add(node);
        _visual[fid] = Visual(node);

        if (Str(node["type"]) is "frame" or "component")
        {
            // An image fill on a container: a picture behind its layers.
            if (imageFill != null && Str(imageFill["imageRef"]) is { } iref)
            {
                var bgId = Id(fid + "-bg");
                _out.Nodes.Add(new JsonObject
                {
                    ["id"] = bgId, ["type"] = "image", ["parent"] = id, ["key"] = NextKey(id), ["name"] = "Background", ["figmaId"] = fid + "-bg",
                    ["x"] = 0, ["y"] = 0, ["w"] = R(box.W), ["h"] = R(box.H), ["absolute"] = true, ["fit"] = Str(imageFill["scaleMode"]) == "FIT" ? "fit" : "fill", ["cmsType"] = "none",
                });
                _out.ImageFills[bgId] = iref;
            }
            var set = type == "COMPONENT_SET" ? Str(f["name"]) ?? "Component" : null;
            foreach (var c in Kids(f)) Layer(c, id, box.X, box.Y, set);
        }
    }

    private void Instance(JsonObject f, string parent, double px, double py)
    {
        var fid = Str(f["id"])!;
        var id = Id(fid);
        var node = new JsonObject
        {
            ["id"] = id, ["type"] = "instance", ["parent"] = parent, ["key"] = _lastKey[parent + "#" + fid], ["name"] = Str(f["name"]) ?? "Instance",
            ["componentId"] = Id(Str(f["componentId"])!), ["figmaId"] = fid,
        };
        Place(node, Box(f), px, py);
        Sizing(node, f);
        if (f["visible"]?.GetValue<bool>() == false) node["visible"] = false;
        if (Num(f["opacity"]) is { } op && op < 1) node["opacity"] = Math.Round(op, 3);
        Interaction(node, f);

        // Overrides: layers inside the instance that differ from the component's (ids "I<instance>;<layer>;<nested layer>").
        var overrides = new JsonObject();
        void Walk(JsonObject n)
        {
            foreach (var c in Kids(n))
            {
                var cid = Str(c["id"]) ?? "";
                if (cid.StartsWith('I'))
                {
                    var segs = cid[1..].Split(';');
                    if (segs.Length >= 2 && _visual.TryGetValue(segs[^1], out var baseProps))
                    {
                        var path = string.Join('/', segs.Skip(1).Select(Id));
                        var mine = new JsonObject();
                        var t = Str(c["type"]);
                        if (t == "TEXT") { mine["text"] = Str(c["characters"]) ?? ""; Text(mine, c); }
                        if (Str(baseProps["type"]) == "vector") { Common(mine, c, image: false); VectorLook(mine, c, _outlined.Contains(segs[^1])); }
                        else if (!Rendered.Contains(t ?? "")) Common(mine, c, image: Str(baseProps["type"]) == "image");
                        if (c["visible"]?.GetValue<bool>() == false) mine["visible"] = false; else if (baseProps["visible"]?.GetValue<bool>() == false) mine["visible"] = true;
                        var diff = new JsonObject();
                        foreach (var p in OverrideProps)
                        {
                            var a = mine[p]?.ToJsonString();
                            var b = baseProps[p]?.ToJsonString();
                            if (a != b && (a != null || p == "visible")) diff[p] = mine[p]?.DeepClone();
                        }
                        if (diff.Count > 0) overrides[path] = diff;
                        var img = Visible(c["fills"]).FirstOrDefault(p => Str(p["type"]) == "IMAGE");
                        if (img != null && Str(img["imageRef"]) is { } r && Str(baseProps["figmaImage"]) != r) _out.ImageOverrides.Add((id, path, r));
                    }
                }
                Walk(c);
            }
        }
        Walk(f);
        if (overrides.Count > 0) node["overrides"] = overrides;
        _out.Nodes.Add(node);
    }

    // ------------------------------------------------------------------------------------------------ properties
    private readonly record struct Rect(double X, double Y, double W, double H);

    private static Rect Box(JsonObject f) => Box(f, "absoluteBoundingBox") ?? new Rect(0, 0, 100, 100);
    private static Rect? Box(JsonObject f, string prop) =>
        f[prop] is JsonObject b && Num(b["width"]) is { } w && Num(b["height"]) is { } h ? new Rect(Num(b["x"]) ?? 0, Num(b["y"]) ?? 0, w, h) : null;

    private static void Place(JsonObject node, Rect b, double px, double py)
    {
        node["x"] = R(b.X - px);
        node["y"] = R(b.Y - py);
        node["w"] = R(Math.Max(1, b.W));
        node["h"] = R(Math.Max(1, b.H));
    }

    private void Common(JsonObject node, JsonObject f, bool image)
    {
        if (f["visible"]?.GetValue<bool>() == false) node["visible"] = false;
        if (Num(f["opacity"]) is { } op && op < 1) node["opacity"] = Math.Round(op, 3);
        if (f["locked"]?.GetValue<bool>() == true) node["locked"] = true;
        var fills = Visible(f["fills"]).ToList();
        if (!image && fills.FirstOrDefault(p => Str(p["type"]) == "SOLID") is { } solid && Paint(solid["color"], (Num(solid["opacity"]) ?? 1)) is { } fill) node["fill"] = fill;
        else if (!image && fills.FirstOrDefault(p => Str(p["type"])?.StartsWith("GRADIENT") == true) is { } g && Gradient(g, node) is { } gfill)
        {
            node["fill"] = gfill;
            if (Str(g["type"]) is not ("GRADIENT_LINEAR" or "GRADIENT_RADIAL"))
                Warn("gradient", "Angular and diamond gradients on frames became radial gradients.");
        }
        if (fills.FirstOrDefault(p => Str(p["type"]) == "IMAGE") is { } imgFill && Str(imgFill["imageRef"]) is { } iref) node["figmaImage"] = iref;
        if (Visible(f["strokes"]).FirstOrDefault(p => Str(p["type"]) == "SOLID") is { } st && Num(f["strokeWeight"]) is { } sw && sw > 0
            && Paint(st["color"], Num(st["opacity"]) ?? 1) is JsonObject sp)
            node["stroke"] = new JsonObject { ["color"] = sp["color"]!.DeepClone(), ["width"] = R(sw) };
        var radius = Num(f["cornerRadius"]) ?? ((f["rectangleCornerRadii"] as JsonArray)?.Select(x => Num(x) ?? 0).DefaultIfEmpty(0).Max());
        if (radius is > 0) node["radius"] = R(radius.Value);
        var effects = ((f["effects"] as JsonArray) ?? []).OfType<JsonObject>().Where(e => e["visible"]?.GetValue<bool>() != false).ToList();
        var fx = new JsonArray();
        foreach (var e in effects)
        {
            var t = Str(e["type"]);
            if (t is "DROP_SHADOW" or "INNER_SHADOW")
            {
                var sh = new JsonObject { ["type"] = t == "DROP_SHADOW" ? "drop" : "inner", ["x"] = R(Num(e["offset"]?["x"]) ?? 0), ["y"] = R(Num(e["offset"]?["y"]) ?? 0), ["blur"] = R(Num(e["radius"]) ?? 0), ["color"] = HexA(e["color"]) };
                if (Num(e["spread"]) is { } spr && spr != 0) sh["spread"] = R(spr);
                fx.Add(sh);
            }
            // Figma's blur radius is about twice CSS's blur().
            else if (t is "LAYER_BLUR" or "BACKGROUND_BLUR" && Num(e["radius"]) is { } br && br > 0)
                fx.Add(new JsonObject { ["type"] = t == "LAYER_BLUR" ? "layer-blur" : "bg-blur", ["radius"] = R(br / 2) });
        }
        if (fx.Count > 0) node["effects"] = fx;
        if (Str(f["blendMode"]) is { } bm && bm is not ("PASS_THROUGH" or "NORMAL"))
        {
            var css = bm.ToLowerInvariant().Replace('_', '-');
            if (BlendModes.Contains(css)) node["blend"] = css;
            else Warn("blend", "Linear burn and linear dodge blend modes were left out (CSS has no match for them).");
        }
        if (f["clipsContent"]?.GetValue<bool>() == true) node["clip"] = true;
        Sizing(node, f);
        Interaction(node, f);
        Bindings(node, f);
    }

    private static void Sizing(JsonObject node, JsonObject f)
    {
        static string? Map(string? s) => s switch { "HUG" => "hug", "FILL" => "fill", _ => null };
        if (Map(Str(f["layoutSizingHorizontal"])) is { } sx) node["sizeX"] = sx;
        if (Map(Str(f["layoutSizingVertical"])) is { } sy) node["sizeY"] = sy;
        if (Str(f["layoutPositioning"]) == "ABSOLUTE") node["absolute"] = true;
    }

    private void AutoLayout(JsonObject node, JsonObject f)
    {
        var mode = Str(f["layoutMode"]);
        if (mode is not ("HORIZONTAL" or "VERTICAL")) return;
        node["layout"] = mode == "HORIZONTAL" ? "row" : "column";
        if (Num(f["itemSpacing"]) is { } gap && gap != 0) node["gap"] = R(gap);
        foreach (var (prop, figma) in new[] { ("padT", "paddingTop"), ("padR", "paddingRight"), ("padB", "paddingBottom"), ("padL", "paddingLeft") })
            if (Num(f[figma]) is { } p && p != 0) node[prop] = R(p);
        var justify = Str(f["primaryAxisAlignItems"]) switch { "CENTER" => "center", "MAX" => "end", "SPACE_BETWEEN" => "between", _ => null };
        if (justify != null) node["justify"] = justify;
        var align = Str(f["counterAxisAlignItems"]) switch { "CENTER" => "center", "MAX" => "end", _ => null };
        if (align != null) node["align"] = align;
        if (Str(f["layoutWrap"]) == "WRAP") Warn("wrap", "Wrapping auto layout came across as a single row.");
    }

    private void Text(JsonObject node, JsonObject f)
    {
        node["text"] = Str(f["characters"]) ?? "";
        var s = f["style"] as JsonObject;
        if (s is null) return;
        if (Str(s["fontFamily"]) is { Length: > 0 } fam) node["fontFamily"] = $"\"{fam.Replace("\"", "")}\", system-ui, sans-serif";
        if (Num(s["fontSize"]) is { } size) node["fontSize"] = R(size);
        if (Num(s["fontWeight"]) is { } weight && weight != 400) node["fontWeight"] = (int)weight;
        if (s["italic"]?.GetValue<bool>() == true) node["italic"] = true;
        if (Num(s["letterSpacing"]) is { } ls && ls != 0) node["letterSpacing"] = R(ls);
        if (Str(s["lineHeightUnit"]) != "INTRINSIC_%" && Num(s["lineHeightPx"]) is { } lh && Num(s["fontSize"]) is { } fs && fs > 0) node["lineHeight"] = Math.Round(lh / fs, 3);
        var align = Str(s["textAlignHorizontal"]) switch { "CENTER" => "center", "RIGHT" => "right", _ => null };
        if (align != null) node["textAlign"] = align;
        node["textSize"] = Str(s["textAutoResize"]) switch { "WIDTH_AND_HEIGHT" => "auto-width", "HEIGHT" => "auto-height", _ => "fixed" };
        Runs(node, f, s);
    }

    /// <summary>
    /// Mixed styles: characterStyleOverrides (a style number per character) and styleOverrideTable become runs of weight,
    /// slant, underline or strike-through, colour and link. Other differences (size, font) keep the layer's style.
    /// </summary>
    private void Runs(JsonObject node, JsonObject f, JsonObject s)
    {
        var text = node["text"]!.ToString();
        var baseWeight = (int)(Num(s["fontWeight"]) ?? 400);
        var baseItalic = s["italic"]?.GetValue<bool>() == true;
        var baseDeco = Str(s["textDecoration"]);
        var baseColor = Visible(f["fills"]).FirstOrDefault() is JsonObject bf && Str(bf["type"]) == "SOLID" ? HexA(bf["color"], Num(bf["opacity"]) ?? 1) : null;
        var table = f["styleOverrideTable"] as JsonObject;
        var per = f["characterStyleOverrides"] as JsonArray ?? [];
        var styles = new Dictionary<int, JsonObject?>();
        JsonObject? StyleFor(int id)
        {
            if (id == 0) return null;
            if (styles.TryGetValue(id, out var done)) return done;
            var o = table?[id.ToString()] as JsonObject;
            var r = new JsonObject();
            if (o != null)
            {
                if (Num(o["fontWeight"]) is { } w && (int)w != baseWeight) r["fontWeight"] = Math.Clamp((int)Math.Round(w / 100) * 100, 100, 900);
                if (o["italic"] is JsonValue iv && iv.TryGetValue<bool>(out var it) && it != baseItalic) r["italic"] = it;
                var deco = Str(o["textDecoration"]) ?? baseDeco;
                if (deco == "UNDERLINE") r["underline"] = true;
                if (deco == "STRIKETHROUGH") r["strike"] = true;
                if (Visible(o["fills"]).FirstOrDefault() is JsonObject fill && Str(fill["type"]) == "SOLID" && HexA(fill["color"], Num(fill["opacity"]) ?? 1) is var c && c != baseColor) r["color"] = c;
                if (Str(o["hyperlink"]?["url"]) is { } url && Document.IsRunLink(url)) r["href"] = url;
                if ((Num(o["fontSize"]) is { } size && size != Num(s["fontSize"])) || (Str(o["fontFamily"]) is { } fam && fam != Str(s["fontFamily"])))
                    Warn("mixed-size", "Parts of a text in another size or font came across in the text's own size and font.");
            }
            else if (baseDeco is "UNDERLINE" or "STRIKETHROUGH") r[baseDeco == "UNDERLINE" ? "underline" : "strike"] = true;
            return styles[id] = r.Count > 0 ? r : null;
        }
        JsonObject? BaseRun() => baseDeco == "UNDERLINE" ? new JsonObject { ["underline"] = true } : baseDeco == "STRIKETHROUGH" ? new JsonObject { ["strike"] = true } : null;
        var runs = new JsonArray();
        JsonObject? open = null;
        string? openKey = null;
        for (var i = 0; i < text.Length; i++)
        {
            var id = i < per.Count ? (int)(Num(per[i]) ?? 0) : 0;
            var st = id == 0 ? BaseRun() : StyleFor(id);
            var key = st?.ToJsonString();
            if (open != null && key == openKey) { open["end"] = i + 1; continue; }
            open = null; openKey = null;
            if (st == null) continue;
            open = new JsonObject { ["start"] = i, ["end"] = i + 1 };
            foreach (var (k, v) in st) open[k] = v?.DeepClone();
            openKey = key;
            runs.Add(open);
        }
        if (runs.Count is > 0 and <= 500) node["runs"] = runs;
    }

    private void Interaction(JsonObject node, JsonObject f)
    {
        OverlaySettings(f);
        foreach (var i in ((f["interactions"] as JsonArray) ?? []).OfType<JsonObject>())
        {
            if (Str(i["trigger"]?["type"]) != "ON_CLICK") continue;
            foreach (var a in ((i["actions"] as JsonArray) ?? []).OfType<JsonObject>())
            {
                var type = Str(a["type"]);
                if (type == "BACK") { node["onClick"] = new JsonObject { ["to"] = "", ["action"] = "back", ["transition"] = "instant" }; return; }
                if (type == "CLOSE") { node["onClick"] = new JsonObject { ["to"] = "", ["action"] = "close", ["transition"] = "instant" }; return; }
                if (type == "URL" && Str(a["url"]) is { } url && Document.IsPrototypeLink(url)) { node["onClick"] = new JsonObject { ["to"] = "", ["action"] = "url", ["url"] = url, ["transition"] = "instant" }; return; }
                if (type != "NODE" || Str(a["destinationId"]) is not { } dest) continue;
                var nav = Str(a["navigation"]);
                if (nav is not (null or "NAVIGATE" or "OVERLAY" or "SWAP")) continue;
                var t = a["transition"] as JsonObject;
                var click = new JsonObject
                {
                    ["to"] = Id(dest),
                    ["transition"] = Transition(Str(t?["type"]), Str(t?["direction"])),
                    ["duration"] = (int)Math.Round((Num(t?["duration"]) ?? 0.3) * 1000),
                };
                if (nav is "OVERLAY" or "SWAP")
                {
                    click["action"] = "overlay";
                    if (click["transition"]!.ToString() == "smart") click["transition"] = "dissolve";
                    if (nav == "SWAP") Warn("swap", "Swapped overlays came across as overlays opened on top.");
                }
                node["onClick"] = click;
                return;
            }
        }
        if (Str(f["transitionNodeID"]) is { } legacy)
            node["onClick"] = new JsonObject { ["to"] = Id(legacy), ["transition"] = "dissolve", ["duration"] = (int)(Num(f["transitionDuration"]) ?? 300) };
    }

    private readonly Dictionary<string, JsonObject> _overlays = [];

    /// <summary>A frame's settings for when it's opened as an overlay: where it sits, the backdrop, whether a click outside closes it.</summary>
    private void OverlaySettings(JsonObject f)
    {
        if (Str(f["id"]) is not { } fid || (f["overlayPositionType"] is null && f["overlayBackground"] is null && f["overlayBackgroundInteraction"] is null)) return;
        var o = new JsonObject
        {
            ["position"] = Str(f["overlayPositionType"]) switch
            {
                "TOP_CENTER" or "TOP_LEFT" or "TOP_RIGHT" => "top",
                "BOTTOM_CENTER" or "BOTTOM_LEFT" or "BOTTOM_RIGHT" => "bottom",
                _ => "center",
            },
            ["closeOutside"] = Str(f["overlayBackgroundInteraction"]) == "CLOSE_ON_CLICK_OUTSIDE",
        };
        if (f["overlayBackground"] is JsonObject bg && Str(bg["type"]) == "SOLID_COLOR" && bg["color"] is JsonObject c) o["backdrop"] = HexA(c);
        _overlays[Id(fid)] = o;
    }

    private static string Transition(string? type, string? direction) => type switch
    {
        null or "INSTANT" => "instant",
        "SMART_ANIMATE" => "smart",
        "MOVE_IN" or "PUSH" or "SLIDE_IN" or "MOVE_OUT" or "SLIDE_OUT" => direction switch { "RIGHT" => "slide-right", "TOP" => "slide-up", "BOTTOM" => "slide-down", _ => "slide-left" },
        _ => "dissolve",
    };

    private void Bindings(JsonObject node, JsonObject f)
    {
        var vars = new JsonObject();
        string? Bound(JsonNode? v) => (v is JsonArray a ? a.FirstOrDefault() : v)?["id"]?.ToString() is { } vid && _varIds.TryGetValue(vid, out var aid) ? aid : null;
        var bv = f["boundVariables"] as JsonObject;
        if ((Bound(bv?["fills"]) ?? Bound(Visible(f["fills"]).FirstOrDefault()?["boundVariables"]?["color"])) is { } fill && node["fill"] != null) vars["fill"] = fill;
        if ((Bound(bv?["strokes"]) ?? Bound(Visible(f["strokes"]).FirstOrDefault()?["boundVariables"]?["color"])) is { } stroke && node["stroke"] != null) vars["stroke"] = stroke;
        if ((Bound(bv?["cornerRadius"]) ?? Bound(bv?["topLeftRadius"])) is { } radius) vars["radius"] = radius;
        if (Bound(bv?["itemSpacing"]) is { } gap) vars["gap"] = gap;
        if (Bound(bv?["fontSize"]) is { } fontSize) vars["fontSize"] = fontSize;
        if (vars.Count > 0) node["vars"] = vars;
        if (f["explicitVariableModes"] is JsonObject modes)
        {
            var m = new JsonObject();
            foreach (var (cid, mode) in modes)
                if (_collectionIds.TryGetValue(cid, out var col) && _modeIds.TryGetValue($"{cid}|{mode}", out var mid)) m[col] = mid;
            if (m.Count > 0) node["modes"] = m;
        }
    }

    private static readonly HashSet<string> VectorTypes = ["VECTOR", "LINE", "STAR", "REGULAR_POLYGON", "BOOLEAN_OPERATION"];

    /// <summary>
    /// The outline to draw a vector layer with, in its own box: the fill's outline (stroke centred on it, as Atelier draws
    /// strokes), or for a stroke-only layer the stroke's outline, filled with the stroke colour (exact for open paths, whose
    /// centre line Figma doesn't send). Null when it can't be drawn exactly (several or non-solid paints, a fill with an inside
    /// or outside stroke, mixed winding rules, no geometry): the layer stays a picture.
    /// </summary>
    internal static (string Path, double X, double Y, double W, double H, bool EvenOdd, bool Outline)? VectorGeometry(JsonObject f, double[]? turn = null)
    {
        var fills = Visible(f["fills"]).ToList();
        var strokes = Visible(f["strokes"]).ToList();
        if (fills.Count > 1 || strokes.Count > 1 || fills.Concat(strokes).Any(p => Str(p["type"]) != "SOLID")) return null;
        var hasStroke = strokes.Count == 1 && (Num(f["strokeWeight"]) ?? 0) > 0;
        var fillGeo = ((f["fillGeometry"] as JsonArray) ?? []).OfType<JsonObject>().ToList();
        var strokeGeo = ((f["strokeGeometry"] as JsonArray) ?? []).OfType<JsonObject>().ToList();
        List<JsonObject> use;
        bool outline;
        var dashed = f["strokeDashes"] is JsonArray { Count: > 0 };   // a stroke's outline has the dashes; a centred stroke wouldn't
        if (fills.Count == 1 && fillGeo.Count > 0 && (!hasStroke || (Str(f["strokeAlign"]) ?? "CENTER") == "CENTER" && !dashed)) (use, outline) = (fillGeo, false);
        else if (fills.Count == 0 && hasStroke && strokeGeo.Count > 0) (use, outline) = (strokeGeo, true);
        else return null;
        var rules = use.Select(g => Str(g["windingRule"]) == "EVENODD").Distinct().ToList();
        if (rules.Count > 1) return null;
        if (FigmaPaths.Normalize(use.Select(g => Str(g["path"]) ?? ""), turn) is not { } n) return null;
        return (n.Path, n.X, n.Y, n.W, n.H, rules[0], outline);
    }

    /// <summary>A vector's look after <see cref="Common"/>: no corner radius (the outline has it), line ends and joins, and a
    /// stroke-outline vector filled with the stroke colour (and its variable).</summary>
    private static void VectorLook(JsonObject node, JsonObject f, bool outline)
    {
        node.Remove("radius");
        node.Remove("clip");
        if (node["vars"] is JsonObject v0) v0.Remove("radius");
        if (outline)
        {
            var st = Visible(f["strokes"]).FirstOrDefault();
            node.Remove("stroke");
            node.Remove("fill");
            if (st != null && Paint(st["color"], Num(st["opacity"]) ?? 1) is { } paint) node["fill"] = paint;
            if (node["vars"] is JsonObject v)
            {
                v.Remove("fill");
                if (v["stroke"] is { } sv) { v.Remove("stroke"); if (node["fill"] != null) v["fill"] = sv; }
                if (v.Count == 0) node.Remove("vars");
            }
            return;
        }
        if (node["vars"] is JsonObject v1 && v1.Count == 0) node.Remove("vars");
        if (node["stroke"] == null) return;
        var cap = Str(f["strokeCap"]) switch { "ROUND" => "round", "SQUARE" => "square", _ => null };
        if (cap != null) node["strokeCap"] = cap;
        var join = Str(f["strokeJoin"]) switch { "ROUND" => "round", "BEVEL" => "bevel", _ => null };
        if (join != null) node["strokeJoin"] = join;
    }

    /// <summary>
    /// A rotated layer's turn as [a, b, c, d, e, f] (x' = a·x + c·y + e, y' = b·x + d·y + f) from its relativeTransform, with
    /// the translation chosen so the turned size box starts where absoluteBoundingBox does. Null without a transform or
    /// when it also scales or skews (Figma keeps sizes in size, so a plain turn has columns of length 1).
    /// </summary>
    internal static double[]? Turn(JsonObject f)
    {
        if (f["relativeTransform"] is not JsonArray { Count: 2 } rt || rt[0] is not JsonArray { Count: 3 } r0 || rt[1] is not JsonArray { Count: 3 } r1) return null;
        if (Num(r0[0]) is not { } a || Num(r1[0]) is not { } b || Num(r0[1]) is not { } c || Num(r1[1]) is not { } d) return null;
        if (Math.Abs(Math.Sqrt(a * a + b * b) - 1) > 0.01 || Math.Abs(Math.Sqrt(c * c + d * d) - 1) > 0.01 || Math.Abs(a * c + b * d) > 0.01) return null;
        if (f["size"] is not JsonObject size || Num(size["x"]) is not { } w || Num(size["y"]) is not { } h) return null;
        var xs = new[] { 0.0, a * w, c * h, a * w + c * h };
        var ys = new[] { 0.0, b * w, d * h, b * w + d * h };
        return [a, b, c, d, -xs.Min(), -ys.Min()];
    }

    private static JsonObject Visual(JsonObject node)
    {
        var o = new JsonObject();
        foreach (var p in OverrideProps.Append("type").Append("figmaImage"))
            if (node[p] is { } v) o[p] = v.DeepClone();
        return o;
    }

    // ------------------------------------------------------------------------------------------------ helpers
    private static bool Rotated(JsonObject f) => Num(f["rotation"]) is { } r && Math.Abs(r) > 0.001;
    private static bool HasMask(JsonObject f) => Kids(f).Any(c => c["isMask"]?.GetValue<bool>() == true);

    /// <summary>
    /// Masks Atelier draws itself: rectangles, ellipses and vector layers used by their outline (an outline mask, or an alpha
    /// mask painted in opaque solid colour), not rotated unless they turn into vectors. Luminance masks and see-through or
    /// image masks keep the group a picture.
    /// </summary>
    private static bool MasksEditable(JsonObject f) => !Rotated(f) && Kids(f).Where(c => c["isMask"]?.GetValue<bool>() == true).All(m =>
    {
        var t = Str(m["type"]) ?? "";
        if (!(t is "RECTANGLE" or "ELLIPSE" || VectorTypes.Contains(t))) return false;
        if (Str(m["maskType"]) == "LUMINANCE") return false;
        if (Str(m["maskType"]) != "VECTOR" && (Visible(m["fills"]).Any(p => Str(p["type"]) != "SOLID" || (Num(p["opacity"]) ?? 1) < 0.999 || (Num(p["color"]?["a"]) ?? 1) < 0.999) || (Num(m["opacity"]) ?? 1) < 0.999)) return false;
        return !Rotated(m) || Turn(m) is not null;
    });
    private static bool EllipseArc(JsonObject f) =>
        f["arcData"] is JsonObject a && (Math.Abs((Num(a["endingAngle"]) ?? 6.2832) - (Num(a["startingAngle"]) ?? 0) - 2 * Math.PI) > 0.01 || (Num(a["innerRadius"]) ?? 0) > 0);

    private static string VariantName(string name)
    {
        // "Size=Large, State=Hover" → "Large, Hover"
        var parts = name.Split(',').Select(p => p.Split('=', 2)).Select(p => (p.Length == 2 ? p[1] : p[0]).Trim()).Where(p => p.Length > 0).ToList();
        return parts.Count > 0 ? string.Join(", ", parts) : name;
    }

    private static IEnumerable<JsonObject> Kids(JsonObject n) => ((n["children"] as JsonArray) ?? []).OfType<JsonObject>();
    private static IEnumerable<JsonObject> Visible(JsonNode? paints) => ((paints as JsonArray) ?? []).OfType<JsonObject>().Where(p => p["visible"]?.GetValue<bool>() != false);
    private static string? Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
    private static double? Num(JsonNode? n) => n is JsonValue v && v.TryGetValue<double>(out var d) ? d : null;
    private static double R(double v) => Math.Round(v, 2);

    private static readonly HashSet<string> BlendModes = ["multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn",
        "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity"];

    /// <summary>A Figma gradient fill as an Atelier paint: linear (angle from its handles) or radial, colour = first stop.</summary>
    private static JsonObject? Gradient(JsonObject g, JsonObject node)
    {
        var stops = ((g["gradientStops"] as JsonArray) ?? []).OfType<JsonObject>()
            .Select(st => new JsonObject { ["pos"] = Math.Round(Math.Clamp(Num(st["position"]) ?? 0, 0, 1), 4), ["color"] = HexA(st["color"], Num(g["opacity"]) ?? 1) }).ToList();
        if (stops.Count == 0) return null;
        var grad = new JsonObject { ["type"] = Str(g["type"]) == "GRADIENT_LINEAR" ? "linear" : "radial", ["stops"] = new JsonArray(stops.Select(x => (JsonNode)x).ToArray()) };
        if (Str(g["type"]) == "GRADIENT_LINEAR")
        {
            var h = (g["gradientHandlePositions"] as JsonArray)?.OfType<JsonObject>().ToList();
            var angle = 180.0;
            if (h is { Count: >= 2 })
            {
                var w = Num(node["w"]) ?? 1; var hh = Num(node["h"]) ?? 1;
                var dx = ((Num(h[1]["x"]) ?? 0) - (Num(h[0]["x"]) ?? 0)) * w;
                var dy = ((Num(h[1]["y"]) ?? 0) - (Num(h[0]["y"]) ?? 0)) * hh;
                if (Math.Abs(dx) + Math.Abs(dy) > 1e-9) angle = (Math.Atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
            }
            grad["angle"] = Math.Round(angle, 2);
        }
        var first = stops[0]["color"]!.GetValue<string>();
        return new JsonObject { ["color"] = first[..7], ["gradient"] = grad };
    }

    /// <summary>#rrggbb, or #rrggbbaa when see-through.</summary>
    private static string HexA(JsonNode? color, double opacity = 1)
    {
        if (color is not JsonObject c) return "#000000";
        var a = (Num(c["a"]) ?? 1) * opacity;
        return a >= 0.999 ? Hex(c) : Hex(c) + ((int)Math.Round(Math.Clamp(a, 0, 1) * 255)).ToString("x2");
    }

    private static JsonObject? Paint(JsonNode? color, double opacity)
    {
        if (color is not JsonObject c) return null;
        var o = new JsonObject { ["color"] = Hex(c) };
        var a = (Num(c["a"]) ?? 1) * opacity;
        if (a < 0.999) o["opacity"] = Math.Round(a, 3);
        return o;
    }

    private static string Hex(JsonObject c)
    {
        static int B(double? v) => (int)Math.Round(Math.Clamp(v ?? 0, 0, 1) * 255);
        return $"#{B(Num(c["r"])):x2}{B(Num(c["g"])):x2}{B(Num(c["b"])):x2}";
    }

    /// <summary>A colour value: #rrggbb, or rgba() when it's see-through.</summary>
    private static string Color(JsonNode v) => v is JsonObject c ? Css(c) : v.ToString();

    private static string Css(JsonNode? color)
    {
        if (color is not JsonObject c) return "#000000";
        var a = Num(c["a"]) ?? 1;
        if (a >= 0.999) return Hex(c);
        static int B(double? v) => (int)Math.Round(Math.Clamp(v ?? 0, 0, 1) * 255);
        return string.Create(CultureInfo.InvariantCulture, $"rgba({B(Num(c["r"]))}, {B(Num(c["g"]))}, {B(Num(c["b"]))}, {Math.Round(a, 3)})");
    }
}

/// <summary>What updating from Figma changes, counted.</summary>
public sealed record FigmaSyncPlan(JsonArray Ops, int Created, int Updated, int Moved, int Deleted, int OwnRemoved, IReadOnlyList<string> Warnings);

/// <summary>
/// Plans "Update from Figma": the edits that make a file's Figma layers (those with a figmaId) match a fresh conversion.
/// Layers are matched by id (so by their Figma id). Properties Atelier adds for the published library (content fields,
/// lists, slots, variant sets, turned-down suggestions) are kept unless Figma itself sets them; layers added in Atelier are
/// kept, unless the Figma layer they're in is gone. Every edit is tried on a copy first, so the plan always applies.
/// </summary>
public static class FigmaSync
{
    private static readonly HashSet<string> Reserved = ["id", "type", "parent", "key"];
    public static readonly HashSet<string> AtelierOwned = ["cmsName", "cmsType", "cmsLink", "cmsList", "cmsSlot", "variantSet", "variantName", "cmsNotPattern"];

    public static FigmaSyncPlan Plan(Document current, IReadOnlyList<JsonObject> desired)
    {
        var scratch = Document.FromJson(current.ToJson());
        var ops = new JsonArray();
        var warnings = new List<string>();
        int created = 0, updated = 0, moved = 0, deleted = 0;
        bool Do(JsonObject op)
        {
            try { scratch.Apply(new JsonArray(op.DeepClone())); ops.Add(op); return true; }
            catch (DocumentException e) { if (warnings.Count < 20) warnings.Add($"Skipped a change to {op["id"] ?? op["node"]?["id"]}: {e.Message}"); return false; }
        }
        var wanted = desired.Select(d => d["id"]!.GetValue<string>()).ToHashSet();

        foreach (var d in desired)
        {
            var id = d["id"]!.GetValue<string>();
            var cur = scratch.Get(id);
            if (cur != null && Document.TypeOf(cur) != d["type"]?.GetValue<string>())
            {
                if (Do(new JsonObject { ["op"] = "delete", ["id"] = id })) deleted++;
                cur = null;
            }
            if (cur is null)
            {
                if (Do(new JsonObject { ["op"] = "create", ["node"] = d.DeepClone() })) created++;
                continue;
            }
            if (Document.ParentOf(cur) != d["parent"]?.GetValue<string>() || cur["key"]?.GetValue<string>() != d["key"]?.GetValue<string>())
                if (Do(new JsonObject { ["op"] = "move", ["id"] = id, ["parent"] = d["parent"]!.DeepClone(), ["key"] = d["key"]!.DeepClone() })) moved++;
            var props = new JsonObject();
            foreach (var (k, v) in d)
                if (!Reserved.Contains(k) && cur[k]?.ToJsonString() != v?.ToJsonString()) props[k] = v?.DeepClone();
            foreach (var (k, _) in cur.ToList())
                if (!Reserved.Contains(k) && !d.ContainsKey(k) && !AtelierOwned.Contains(k)) props[k] = null;
            if (props.Count > 0 && Do(new JsonObject { ["op"] = "set", ["id"] = id, ["props"] = props })) updated++;
        }

        // Figma layers that aren't in Figma any more (the outermost of them: deleting takes what's inside).
        var gone = scratch.Nodes.Values.Where(n => n["figmaId"] != null && !wanted.Contains(n["id"]!.GetValue<string>())).Select(n => n["id"]!.GetValue<string>()).ToHashSet();
        var own = 0;
        foreach (var id in gone.ToList())
        {
            if (gone.Any(g => g != id && scratch.IsAncestor(g, id)) || scratch.Get(id) is null) continue;
            own += scratch.Nodes.Values.Count(n => n["figmaId"] is null && scratch.IsAncestor(id, n["id"]!.GetValue<string>()));
            if (Do(new JsonObject { ["op"] = "delete", ["id"] = id })) deleted++;
        }
        return new FigmaSyncPlan(ops, created, updated, moved, deleted, own, warnings);
    }
}

/// <summary>
/// Figma's vector outlines (absolute M, L, Q, C, Z — plus H and V for safety) joined and moved to their own box, with the box
/// measured on the curves themselves (not their handles).
/// </summary>
public static partial class FigmaPaths
{
    [GeneratedRegex(@"[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?")]
    private static partial Regex Token();

    /// <param name="turn">Applied to every point first ([a, b, c, d, e, f]), for rotated layers.</param>
    public static (string Path, double X, double Y, double W, double H)? Normalize(IEnumerable<string> paths, double[]? turn = null)
    {
        var segs = new List<(char C, double[] P)>();
        foreach (var d in paths)
        {
            var toks = Token().Matches(d).Select(m => m.Value).ToList();
            char cmd = ' ';
            double cx = 0, cy = 0;
            for (var i = 0; i < toks.Count;)
            {
                if (char.IsLetter(toks[i][0]) && toks[i] is not ("e" or "E")) { cmd = toks[i][0]; i++; if (cmd is 'Z' or 'z') { segs.Add(('Z', [])); continue; } }
                int n = cmd switch { 'M' or 'L' => 2, 'H' or 'V' => 1, 'Q' => 4, 'C' => 6, _ => -1 };
                if (n < 0 || i + n > toks.Count) return null;   // relative or arc commands: Figma doesn't send them
                var v = new double[n];
                for (var k = 0; k < n; k++) if (!double.TryParse(toks[i + k], NumberStyles.Float, CultureInfo.InvariantCulture, out v[k])) return null;
                i += n;
                switch (cmd)
                {
                    case 'H': segs.Add(('L', [v[0], cy])); cx = v[0]; break;
                    case 'V': segs.Add(('L', [cx, v[0]])); cy = v[0]; break;
                    default: segs.Add((cmd, v)); cx = v[^2]; cy = v[^1]; break;
                }
                if (cmd == 'M') cmd = 'L';   // numbers after a move are lines
            }
        }
        if (segs.Count == 0) return null;
        // A turn is affine, so turning the end points and control points turns the curves exactly.
        if (turn is { Length: 6 } t)
            foreach (var (_, p) in segs)
                for (var k = 0; k + 1 < p.Length; k += 2)
                    (p[k], p[k + 1]) = (t[0] * p[k] + t[2] * p[k + 1] + t[4], t[1] * p[k] + t[3] * p[k + 1] + t[5]);
        double minX = double.MaxValue, minY = double.MaxValue, maxX = double.MinValue, maxY = double.MinValue;
        void Add(double x, double y) { minX = Math.Min(minX, x); maxX = Math.Max(maxX, x); minY = Math.Min(minY, y); maxY = Math.Max(maxY, y); }
        double px = 0, py = 0;
        foreach (var (c, p) in segs)
        {
            if (c == 'Z') continue;
            if (c == 'Q') { Extrema(px, p[0], p[0], p[2], py, p[1], p[1], p[3], Add, quad: true); }
            else if (c == 'C') { Extrema(px, p[0], p[2], p[4], py, p[1], p[3], p[5], Add, quad: false); }
            Add(p[^2], p[^1]);
            (px, py) = (p[^2], p[^1]);
        }
        var sb = new StringBuilder();
        foreach (var (c, p) in segs)
        {
            if (sb.Length > 0) sb.Append(' ');
            sb.Append(c);
            for (var k = 0; k < p.Length; k++) sb.Append(k == 0 ? "" : " ").Append(F(p[k] - (k % 2 == 0 ? minX : minY)));
        }
        return (sb.ToString(), minX, minY, maxX - minX, maxY - minY);
    }

    private static string F(double v) => Math.Round(v, 3).ToString("0.###", CultureInfo.InvariantCulture);

    /// <summary>Points where a quadratic or cubic curve turns back in x or y (they widen the box past the end points).</summary>
    private static void Extrema(double x0, double x1, double x2, double x3, double y0, double y1, double y2, double y3, Action<double, double> add, bool quad)
    {
        foreach (var t in Roots(x0, x1, x2, x3, quad).Concat(Roots(y0, y1, y2, y3, quad)))
            if (t is > 0 and < 1) add(At(x0, x1, x2, x3, t, quad), At(y0, y1, y2, y3, t, quad));
    }

    private static double At(double a, double b, double c, double d, double t, bool quad) => quad
        ? (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * d
        : Math.Pow(1 - t, 3) * a + 3 * Math.Pow(1 - t, 2) * t * b + 3 * (1 - t) * t * t * c + t * t * t * d;

    private static IEnumerable<double> Roots(double a, double b, double c, double d, bool quad)
    {
        if (quad)
        {
            // derivative 2((b-a) + t(d-2b+a))
            var den = a - 2 * b + d;
            if (Math.Abs(den) > 1e-12) yield return (a - b) / den;
            yield break;
        }
        // derivative of a cubic: 3(At² + Bt + C)
        double A = -a + 3 * b - 3 * c + d, B = 2 * (a - 2 * b + c), C = b - a;
        if (Math.Abs(A) < 1e-12) { if (Math.Abs(B) > 1e-12) yield return -C / B; yield break; }
        var disc = B * B - 4 * A * C;
        if (disc < 0) yield break;
        var sq = Math.Sqrt(disc);
        yield return (-B + sq) / (2 * A);
        yield return (-B - sq) / (2 * A);
    }
}
