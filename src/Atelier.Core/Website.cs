using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Atelier.Core;

/// <summary>One web page as the capture script saw it at each width: "" (desktop), "tablet" and "mobile".</summary>
public sealed class WebsitePage
{
    public string Url { get; set; } = "";
    public string Title { get; set; } = "";
    public Dictionary<string, JsonObject> Captures { get; } = [];
}

/// <summary>A web font a page declares, for families its text uses.</summary>
public sealed record WebFont(string Family, int Weight, string Style, string Url, string Format);

/// <summary>What a website becomes: nodes (parents first, components before their instances) and the pictures to fill in.</summary>
public sealed class WebsiteConversion
{
    public List<JsonObject> Nodes { get; } = [];
    public List<string> Warnings { get; } = [];
    /// <summary>Image node → the picture's address (downloaded by the server).</summary>
    public Dictionary<string, string> Images { get; } = [];
    /// <summary>Image node → a photographed part of a page (see <see cref="WebsiteConverter.ShotKey"/>).</summary>
    public Dictionary<string, string> Shots { get; } = [];
    /// <summary>A different picture in one instance: (instance, override path, address or shot key, is it a shot).</summary>
    public List<(string Instance, string Path, string Source, bool Shot)> PictureOverrides { get; } = [];
    public List<WebFont> Fonts { get; } = [];
    public int Pages { get; set; }
    public int Components { get; set; }
    public int Variables { get; set; }
    public int Layers => Nodes.Count(n => n["type"]?.ToString() is not ("page" or "collection" or "variable"));
}

/// <summary>
/// Turns captured web pages into Atelier nodes: a page per web page with one responsive frame (desktop, and the tablet and
/// mobile captures as breakpoint overrides), auto layout where the children really are evenly stacked, components for
/// headers and footers shared by pages and for repeated siblings (cards), variables for the colours, text sizes, gaps and
/// corner radii used, and links between imported pages as prototype clicks. Positions are kept as captured, so the design
/// matches the site; where a box's children don't stack evenly they're placed where they were.
/// </summary>
public sealed class WebsiteConverter
{
    public const int DesktopWidth = 1440;
    public static readonly (string Id, int Width)[] Breakpoints = [("tablet", 768), ("mobile", 375)];
    public static IEnumerable<string> Widths => new[] { "" }.Concat(Breakpoints.Select(b => b.Id));

    /// <summary>Where a shot of the element at <paramref name="path"/> comes from: the first width it's on.</summary>
    public static string ShotKey(int page, string bp, string path) => $"{page}|{bp}|{path}";

    /// <summary>The elements to photograph at this width: shots that weren't on an earlier width already.</summary>
    public static IEnumerable<JsonObject> ShotsToTake(JsonObject capture, IEnumerable<JsonObject> earlier)
    {
        var seen = earlier.SelectMany(c => All(c["root"] as JsonObject)).Select(n => Str(n["p"])).ToHashSet();
        return All(capture["root"] as JsonObject).Where(n => Str(n["k"]) == "shot" && !seen.Contains(Str(n["p"])));
    }

    // path: repeated cards usually show different icons, so an instance can have its own.
    private static readonly string[] OverrideProps = ["text", "fill", "stroke", "visible", "opacity", "fontSize", "fontWeight", "fontFamily", "italic", "radius", "path"];

    private sealed class N
    {
        public string Id = "";
        public string Type = "frame";            // frame, text, image, rect, instance, component
        public string Path = "";
        public string Tag = "";
        public string Role = "";
        public N? Parent;
        public List<N> Kids = [];
        public Dictionary<string, JsonObject> At = [];   // width → capture node
        public JsonObject Props = [];
        public Dictionary<string, JsonObject> Bp = [];
        public string? Picture;                   // image address
        public string? Shot;                      // shot key
        public string? Href;
        public bool HiddenBase;
        public bool Abs;
        public string? ComponentId;               // instances
        public JsonObject? Overrides;
        public int Page;
        public (double X, double Y, double W, double H)? Fixed;   // a box not from a capture (border lines, backgrounds)
    }

    private readonly WebsiteConversion _out = new();
    private readonly HashSet<string> _warned = [];
    private readonly Dictionary<string, string> _lastKey = [];
    private int _seq;
    private readonly List<(N Frame, string Url)> _frames = [];

    private void Warn(string kind, string text) { if (_warned.Add(kind)) _out.Warnings.Add(text); }
    private string NewId(string prefix) => $"{prefix}{++_seq}";
    private string NextKey(string parent)
    {
        var k = FractionalIndex.Between(_lastKey.GetValueOrDefault(parent), null);
        _lastKey[parent] = k;
        return k;
    }

    public WebsiteConversion Convert(IReadOnlyList<WebsitePage> pages)
    {
        _out.Pages = pages.Count;
        var tops = new List<(N Page, N Frame)>();
        for (var i = 0; i < pages.Count; i++) tops.Add(BuildPage(pages[i], i));

        foreach (var (_, frame) in tops) Layouts(frame);
        var components = Components(tops.Select(t => t.Frame).ToList());
        Tokens(tops.Select(t => t.Frame).Concat(components).ToList());
        Links(tops.Select(t => t.Frame).Concat(components));
        Fonts(pages, components);

        // Root order: the web pages, then the components page; variables after them. Emitted with parents first.
        var pageKeys = tops.Select(_ => NextKey("root")).ToList();
        var compPageKey = components.Count > 0 ? NextKey("root") : null;
        EmitTokens();
        if (compPageKey != null)
        {
            var cp = new JsonObject { ["id"] = "wcomponents", ["type"] = "page", ["parent"] = "root", ["key"] = compPageKey, ["name"] = "Components", ["fill"] = new JsonObject { ["color"] = "#f4f5f7" } };
            _out.Nodes.Add(cp);
            double y = 0;
            foreach (var c in components)
            {
                c.Props["x"] = 0; c.Props["y"] = R(y);
                y += (Num(c.Props["h"]) ?? 100) + 80;
                Emit(c, "wcomponents");
            }
        }
        for (var i = 0; i < tops.Count; i++)
        {
            var (page, frame) = tops[i];
            _out.Nodes.Add(new JsonObject
            {
                ["id"] = page.Id, ["type"] = "page", ["parent"] = "root", ["key"] = pageKeys[i], ["name"] = page.Props["name"]!.ToString(),
                ["fill"] = new JsonObject { ["color"] = "#e9ebee" }, ["startFrame"] = frame.Id, ["webUrl"] = pages[i].Url,
            });
            Emit(frame, page.Id);
        }
        _out.Components = components.Count;
        return _out;
    }

    // ------------------------------------------------------------------------------------------------ building
    private (N Page, N Frame) BuildPage(WebsitePage page, int index)
    {
        var desk = page.Captures.GetValueOrDefault("") ?? throw new ArgumentException("A page needs its desktop capture.");
        var title = (page.Title.Length > 0 ? page.Title : Str(desk["title"]) ?? "").Trim();
        var pageNode = new N { Id = $"wp{index + 1}", Type = "page", Page = index };
        pageNode.Props["name"] = Clip(title.Length > 0 ? ShortTitle(title) : new Uri(page.Url).AbsolutePath, 80);
        var frame = new N { Id = $"wp{index + 1}f", Type = "frame", Path = "body", Tag = "body", Page = index };
        foreach (var (bp, cap) in page.Captures) if (cap["root"] is JsonObject r) frame.At[bp] = r;
        frame.Props["name"] = "Desktop";
        frame.Props["responsive"] = true;
        frame.Props["clip"] = true;
        if (Color(Str(desk["bg"])) is { } bg) frame.Props["fill"] = bg;
        foreach (var (bp, _) in Breakpoints)
            if (page.Captures.TryGetValue(bp, out var c)) frame.Bp[bp] = new JsonObject { ["h"] = R(Num(c["height"]) ?? 900) };
        if (Num(desk["height"]) is { } h) frame.Props["h"] = R(h);
        frame.Props["w"] = (double)DesktopWidth;
        var byPath = new Dictionary<string, N> { ["body"] = frame };
        if (desk["root"] is JsonObject root) foreach (var c in Kids(root)) Build(c, frame, byPath, "", index);

        // Elements that only show at smaller widths (a menu button): hidden in the desktop design, shown at their width.
        foreach (var (bp, _) in Breakpoints)
        {
            if (!page.Captures.TryGetValue(bp, out var cap) || cap["root"] is not JsonObject r) continue;
            void Extra(JsonObject parent, string parentPath)
            {
                foreach (var c in Kids(parent))
                {
                    var p = Str(c["p"]) ?? "";
                    if (byPath.ContainsKey(p)) { Extra(c, p); continue; }
                    if (Str(c["k"]) == "group") { Extra(c, parentPath); continue; }
                    if (!byPath.TryGetValue(parentPath, out var host)) continue;
                    var before = host.Kids.Count;
                    Build(c, host, byPath, bp, index);
                    foreach (var added in host.Kids.Skip(before)) MarkHidden(added, bp);
                }
            }
            Extra(r, "body");
        }
        // Every node finds itself at the other widths by its path.
        foreach (var n in Walk(frame).Skip(1))
            foreach (var (bp, cap) in page.Captures)
                if (!n.At.ContainsKey(bp) && Index(cap).TryGetValue(Own(n.Path), out var at)) n.At[bp] = at;
        _frames.Add((frame, page.Url));
        return (pageNode, frame);
    }

    /// <summary>The element a made-up layer belongs to (a background picture or a border line is its box's).</summary>
    private static string Own(string path) => Regex.Replace(path, "#(bg|b-[a-z]+)$", "");

    private readonly Dictionary<JsonObject, Dictionary<string, JsonObject>> _index = [];
    private Dictionary<string, JsonObject> Index(JsonObject capture)
    {
        if (_index.TryGetValue(capture, out var d)) return d;
        d = [];
        foreach (var n in All(capture["root"] as JsonObject)) if (Str(n["p"]) is { } p) d.TryAdd(p, n);
        return _index[capture] = d;
    }

    private static void MarkHidden(N n, string bp)
    {
        n.HiddenBase = true;
        n.Props["visible"] = false;
        (n.Bp.TryGetValue(bp, out var o) ? o : n.Bp[bp] = []) ["visible"] = true;
    }

    /// <param name="first">The width this capture node is from ("" for desktop).</param>
    private void Build(JsonObject c, N parent, Dictionary<string, N> byPath, string first, int page)
    {
        var kind = Str(c["k"]);
        var path = Str(c["p"]) ?? "";
        if (kind == "group") { byPath[path] = parent; foreach (var k in Kids(c)) Build(k, parent, byPath, first, page); return; }
        var n = new N { Id = NewId("w"), Path = path, Tag = Str(c["tag"]) ?? "", Role = Str(c["role"]) ?? "", Parent = parent, Page = page };
        n.At[first] = c;
        n.Href = Str(c["href"]);
        n.Abs = Str(c["abs"]) is not null;
        var name = Str(c["name"]) ?? kind ?? "layer";
        switch (kind)
        {
            case "text":
                n.Type = "text";
                Text(n, c);
                n.Props["name"] = Clip(Regex.Replace(Str(c["text"]) ?? "Text", @"\s+", " "), 40);
                parent.Kids.Add(n);
                byPath[path] = n;
                return;
            case "img":
                n.Type = "image";
                n.Picture = Str(c["src"]);
                n.Props["fit"] = Str(c["fit"]) == "fit" ? "fit" : "fill";
                n.Props["name"] = Str(c["alt"]) is { Length: > 0 } alt ? Clip(alt, 40) : "Image";
                Look(n, c, image: true);
                parent.Kids.Add(n);
                byPath[path] = n;
                return;
            case "vector":
                Vector(n, c, page);
                parent.Kids.Add(n);
                byPath[path] = n;
                return;
            case "shot":
                n.Type = "image";
                n.Shot = ShotKey(page, first, path);
                n.Props["fit"] = "fill";
                n.Props["name"] = name.StartsWith("svg", StringComparison.Ordinal) || name == "icon" ? "Icon" : Clip(name, 40);
                n.Props["cmsType"] = "none";
                if (Num(c["opacity"]) is { } op) n.Props["opacity"] = Math.Round(op, 3);
                parent.Kids.Add(n);
                byPath[path] = n;
                return;
        }
        n.Type = "frame";
        n.Props["name"] = Clip(name, 60);
        Look(n, c, image: false);
        byPath[path] = n;
        // A background picture: a layer behind the box's content (or the box itself becomes the picture when it has none).
        if (Str(c["bgImg"]) is { } bgUrl)
        {
            var bgLayer = new N { Id = NewId("w"), Type = "image", Path = path + "#bg", Parent = n, Picture = bgUrl, Abs = true, Page = page };
            bgLayer.At[first] = c;
            bgLayer.Props["name"] = "Background";
            bgLayer.Props["fit"] = Str(c["bgSize"]) is "contain" ? "fit" : "fill";
            if (Num(c["radius"]) is { } br) bgLayer.Props["radius"] = R(br);
            n.Kids.Add(bgLayer);
        }
        // Borders on some sides only (a line under a header): thin layers along those sides.
        if (c["borders"] is JsonArray borders && !Uniform(borders))
            foreach (var b in borders.OfType<JsonObject>())
            {
                var w = Num(b["w"]) ?? 1;
                var line = new N { Id = NewId("w"), Type = "rect", Path = path + "#b-" + Str(b["side"]), Parent = n, Abs = true, Page = page };
                line.At[first] = c;
                line.Props["name"] = "Border " + Str(b["side"]);
                line.Props["fill"] = Color(Str(b["color"])) ?? new JsonObject { ["color"] = "#000000" };
                line.Fixed = Str(b["side"]) switch { "top" => (0, 0, -1, w), "bottom" => (0, -w, -1, w), "left" => (0, 0, w, -1), _ => (-w, 0, w, -1) };
                n.Kids.Add(line);
            }
        var before = n.Kids.Count;
        foreach (var k in Kids(c)) Build(k, n, byPath, first, page);

        // A wrapper that draws nothing and holds one thing in the same place goes away (its child takes its place).
        if (Plain(n) && n.Kids.Count == 1 && before == 0 && n.Kids[0].Type != "rect" && Same(Rect(c), Rect(n.Kids[0].At[first])) && !n.Abs)
        {
            var only = n.Kids[0];
            only.Parent = parent;
            if (only.Href is null) only.Href = n.Href;
            if (only.Tag is "div" or "span" or "a") { only.Tag = n.Tag; if (only.Role.Length == 0) only.Role = n.Role; }
            parent.Kids.Add(only);
            byPath[path] = parent;
            return;
        }
        if (Plain(n) && n.Kids.Count == 0) { byPath[path] = parent; return; }
        parent.Kids.Add(n);
    }

    /// <summary>
    /// An inline SVG drawn as vectors: one vector when it has one look, else an Icon frame holding one full-size vector per
    /// look (shapes next to each other with the same paint are drawn as one path). Paths are in the SVG's own box, so the
    /// layers stretch with it at every width.
    /// </summary>
    private void Vector(N n, JsonObject c, int page)
    {
        var box = Rect(c);
        var shapes = ((c["shapes"] as JsonArray) ?? []).OfType<JsonObject>().ToList();
        var groups = new List<(JsonObject Look, string Key, bool Merge, List<string> Paths)>();
        foreach (var sh in shapes)
        {
            if (Str(sh["d"]) is not { Length: > 0 } d || !Document.PathPattern().IsMatch(d)) continue;
            var look = VectorLook(sh);
            var key = look.ToJsonString();
            // Only shapes that can't show through each other merge (opaque fills, no evenodd holes across shapes), and only
            // ones next to each other, so the order things are drawn in stays the same.
            var mergeable = Str(sh["rule"]) != "evenodd" && (Num(sh["op"]) ?? 1) >= 0.999 && (Num(sh["fo"]) ?? 1) >= 0.999;
            if (mergeable && groups.Count > 0 && groups[^1].Merge && groups[^1].Key == key) groups[^1].Paths.Add(d);
            else groups.Add((look, key, mergeable, [d]));
        }
        var name = Str(c["name"]) is { } nm && !nm.StartsWith("svg", StringComparison.Ordinal) ? Clip(nm, 40) : "Icon";
        void Apply(N v, JsonObject look, List<string> paths)
        {
            v.Type = "vector";
            v.Props["path"] = string.Join(" ", paths);
            v.Props["vw"] = R(Math.Max(box.W, 0.01));
            v.Props["vh"] = R(Math.Max(box.H, 0.01));
            foreach (var (k, val) in look) v.Props[k] = val?.DeepClone();
        }
        n.Props["cmsType"] = "none";
        if (Num(c["opacity"]) is { } op && op < 0.999) n.Props["opacity"] = Math.Round(op, 3);
        if (groups.Count == 1)
        {
            Apply(n, groups[0].Look, groups[0].Paths);
            n.Props["name"] = name;
            return;
        }
        n.Type = "frame";
        n.Props["name"] = name;
        for (var i = 0; i < groups.Count; i++)
        {
            var v = new N { Id = NewId("w"), Path = n.Path + "#v" + i, Parent = n, Page = page, Fixed = (0, 0, -1, -1) };
            v.At[n.At.Keys.First()] = c;
            Apply(v, groups[i].Look, groups[i].Paths);
            v.Props["name"] = $"Shape {i + 1}";
            n.Kids.Add(v);
        }
    }

    /// <summary>One shape's paint: fill, stroke (width already in page pixels), line ends and joins, fill rule, opacity.</summary>
    private static JsonObject VectorLook(JsonObject sh)
    {
        var o = new JsonObject();
        if (Str(sh["fill"]) is { } f && ParseColor(f) is { } fc && fc.A * (Num(sh["fo"]) ?? 1) >= 0.01)
        {
            var a = fc.A * (Num(sh["fo"]) ?? 1);
            o["fill"] = new JsonObject { ["color"] = Hex(fc.R, fc.G, fc.B) };
            if (a < 0.999) o["fill"]!["opacity"] = Math.Round(a, 3);
        }
        if (Str(sh["stroke"]) is { } st && ParseColor(st) is { } sc && (Num(sh["sw"]) ?? 0) > 0)
        {
            var a = Math.Clamp(sc.A * (Num(sh["so"]) ?? 1), 0, 1);
            var hex = Hex(sc.R, sc.G, sc.B) + (a < 0.999 ? ((int)Math.Round(a * 255)).ToString("x2", CultureInfo.InvariantCulture) : "");
            o["stroke"] = new JsonObject { ["color"] = hex, ["width"] = R(Num(sh["sw"]) ?? 1) };
            if (Str(sh["cap"]) is "round" or "square") o["strokeCap"] = Str(sh["cap"]);
            if (Str(sh["join"]) is "round" or "bevel") o["strokeJoin"] = Str(sh["join"]);
        }
        if (Str(sh["rule"]) == "evenodd") o["fillRule"] = "evenodd";
        if (Num(sh["op"]) is { } op && op < 0.999) o["opacity"] = Math.Round(op, 3);
        return o;
    }

    private static bool Plain(N n) =>
        n.Props["fill"] is null && n.Props["stroke"] is null && n.Props["effects"] is null && n.Props["opacity"] is null && n.Props["clip"] is null && n.Props["blend"] is null;

    private static bool Uniform(JsonArray borders) =>
        borders.Count == 4 && borders.OfType<JsonObject>().Select(b => (Num(b["w"]), Str(b["color"]))).Distinct().Count() == 1;

    private void Look(N n, JsonObject c, bool image)
    {
        if (!image && Str(c["gradient"]) is { } g)
        {
            if (Gradient(g) is { } gp) n.Props["fill"] = gp;
            else Warn("gradient", "Some backgrounds use gradients Atelier can't draw; they came across as their first colour or none.");
        }
        if (!image && n.Props["fill"] is null && Color(Str(c["bg"])) is { } bg) n.Props["fill"] = bg;
        if (c["borders"] is JsonArray borders && Uniform(borders) && borders[0] is JsonObject b && Color(Str(b["color"])) is { } sc)
            n.Props["stroke"] = new JsonObject { ["color"] = sc["color"]!.DeepClone(), ["width"] = R(Num(b["w"]) ?? 1) };
        if (Num(c["radius"]) is { } r && r > 0) n.Props["radius"] = R(r);
        if (Str(c["shadow"]) is { } sh && Shadows(sh) is { Count: > 0 } fx) n.Props["effects"] = fx;
        if (Num(c["opacity"]) is { } op && op < 0.999) n.Props["opacity"] = Math.Round(op, 3);
        if (c["clip"]?.GetValue<bool>() == true && !image) n.Props["clip"] = true;
        if (Str(c["blend"]) is { } bl && BlendModes.Contains(bl)) n.Props["blend"] = bl;
    }

    private void Text(N n, JsonObject c)
    {
        n.Props["text"] = Str(c["text"]) ?? "";
        var f = c["font"] as JsonObject ?? [];
        var stack = Str(f["stack"]) ?? Str(f["family"]) ?? "";
        if (stack.Length > 0) n.Props["fontFamily"] = Clip(stack, 200);
        var size = Num(f["size"]) ?? 16;
        n.Props["fontSize"] = R(size);
        if (Num(f["weight"]) is { } w && (int)w != 400) n.Props["fontWeight"] = (int)w;
        if (f["italic"]?.GetValue<bool>() == true) n.Props["italic"] = true;
        if (Num(f["lh"]) is { } lh && size > 0) n.Props["lineHeight"] = Math.Round(lh / size, 3);
        if (Num(f["ls"]) is { } ls && Math.Abs(ls) > 0.01) n.Props["letterSpacing"] = R(ls);
        var align = Align(Str(f["align"]));
        if (align != null) n.Props["textAlign"] = align;
        if (Color(Str(f["color"])) is { } col) n.Props["fill"] = col;
        n.Props["textSize"] = "auto-height";
        if (c["placeholder"]?.GetValue<bool>() == true) n.Props["name"] = "Placeholder";
    }

    private static string? Align(string? a) => a switch { "center" => "center", "right" or "end" => "right", _ => null };

    // ------------------------------------------------------------------------------------------------ geometry and layout
    private readonly record struct Box(double X, double Y, double W, double H)
    {
        public double R => X + W;
        public double B => Y + H;
    }

    private static Box Rect(JsonObject c) => new(Num(c["x"]) ?? 0, Num(c["y"]) ?? 0, Num(c["w"]) ?? 0, Num(c["h"]) ?? 0);
    private static bool Same(Box a, Box b, double tol = 1) => Math.Abs(a.X - b.X) <= tol && Math.Abs(a.Y - b.Y) <= tol && Math.Abs(a.W - b.W) <= tol && Math.Abs(a.H - b.H) <= tol;

    /// <summary>Where a node is at a width (page coordinates), or null when it isn't there.</summary>
    private static Box? Where(N n, string bp)
    {
        if (n.Fixed is { } f)
        {
            if (n.Parent is null || Where(n.Parent, bp) is not { } p) return null;
            var w = f.W < 0 ? p.W : f.W;
            var h = f.H < 0 ? p.H : f.H;
            return new Box(p.X + (f.X < 0 ? p.W + f.X : f.X), p.Y + (f.Y < 0 ? p.H + f.Y : f.Y), w, h);
        }
        if (!n.At.TryGetValue(bp, out var c)) return null;
        var r = Rect(c);
        if (n.Path.EndsWith("#bg", StringComparison.Ordinal)) return r;
        if (n.Parent is null) return new Box(0, 0, bp.Length == 0 ? DesktopWidth : Breakpoints.First(b => b.Id == bp).Width, Num(c["h"]) ?? 0);
        return r;
    }

    private sealed record Stack(string Dir, double Gap, double PadT, double PadR, double PadB, double PadL, string Justify, string Align);

    /// <summary>The auto layout that puts this box's children exactly where they are at this width, or null.</summary>
    private Stack? StackOf(N n, string bp)
    {
        if (Where(n, bp) is not { } box) return null;
        var kids = n.Kids.Where(k => !k.Abs && k.Fixed is null && !k.Path.EndsWith("#bg", StringComparison.Ordinal)).Select(k => (k, b: Where(k, bp))).Where(x => x.b is not null).Select(x => (x.k, b: x.b!.Value)).ToList();
        if (kids.Count < 2) return null;
        const double tol = 1.6;
        bool Column() { for (var i = 1; i < kids.Count; i++) if (kids[i].b.Y < kids[i - 1].b.B - tol) return false; return true; }
        bool Row() { for (var i = 1; i < kids.Count; i++) if (kids[i].b.X < kids[i - 1].b.R - tol || kids[i].b.Y > kids[i - 1].b.B - tol) return false; return true; }
        var flex = n.At.GetValueOrDefault(bp)?["flex"] as JsonObject;
        var dir = Row() && Str(flex?["dir"]) is null or "row" ? "row" : Column() ? "column" : null;
        if (dir is null) return null;
        double S(Box b) => dir == "row" ? b.X : b.Y;
        double E(Box b) => dir == "row" ? b.R : b.B;
        double CS(Box b) => dir == "row" ? b.Y : b.X;
        double CE(Box b) => dir == "row" ? b.B : b.R;
        var gaps = Enumerable.Range(1, kids.Count - 1).Select(i => S(kids[i].b) - E(kids[i - 1].b)).ToList();
        if (gaps.Max() - gaps.Min() > tol || gaps.Min() < -tol) return null;
        var gap = Math.Max(0, Math.Round(gaps.Average() * 2) / 2);
        var start = S(kids[0].b) - S(box);
        var end = E(box) - E(kids[^1].b);
        if (start < -tol || end < -tol) return null;
        var cs = kids.Select(x => CS(x.b) - CS(box)).ToList();
        var ce = kids.Select(x => CE(box) - CE(x.b)).ToList();
        var cc = kids.Select(x => (CS(x.b) + CE(x.b)) / 2 - (CS(box) + CE(box)) / 2).ToList();
        string align; double cStart, cEnd;
        if (cs.Max() - cs.Min() <= tol) { align = "start"; cStart = cs.Min(); cEnd = ce.Min(); }
        else if (cc.Max() - cc.Min() <= tol) { align = "center"; var off = cc.Average(); cStart = Math.Max(0, 2 * off); cEnd = Math.Max(0, -2 * off); }
        else if (ce.Max() - ce.Min() <= tol) { align = "end"; cStart = cs.Min(); cEnd = ce.Min(); }
        else return null;
        if (cStart < -tol || cEnd < -tol) return null;
        var css = Str(flex?["justify"]) ?? "";
        var justify = css switch
        {
            "center" when Math.Abs(start - end) <= 2 * tol => "center",
            "flex-end" or "end" when end <= tol => "end",
            "space-between" => "between",
            _ => "start",
        };
        double P(double v) => Math.Max(0, R(v));
        var (padMainS, padMainE) = justify == "center" ? (0.0, 0.0) : (start, end);
        if (justify == "between") gap = 0;   // the space is shared out, whatever the width
        return dir == "row"
            ? new Stack(dir, gap, P(cStart), P(padMainE), P(cEnd), P(padMainS), justify, align)
            : new Stack(dir, gap, P(padMainS), P(cEnd), P(padMainE), P(cStart), justify, align);
    }

    private static JsonObject StackProps(Stack s) => new()
    {
        ["layout"] = s.Dir, ["gap"] = s.Gap, ["padT"] = s.PadT, ["padR"] = s.PadR, ["padB"] = s.PadB, ["padL"] = s.PadL, ["justify"] = s.Justify, ["align"] = s.Align,
    };

    /// <summary>Positions, sizes and auto layout for every layer, at the desktop width and (as overrides) at the others.</summary>
    private void Layouts(N frame)
    {
        foreach (var n in Walk(frame))
        {
            // Where the layer's own position comes from: desktop, or, for one that only shows at smaller widths (and everything
            // inside it), the first width it shows at.
            var baseBp = n.HiddenBase ? n.Bp.Keys.FirstOrDefault(k => n.Bp[k]["visible"]?.GetValue<bool>() == true) ?? ""
                : n.At.ContainsKey("") ? "" : Breakpoints.Select(b => b.Id).FirstOrDefault(n.At.ContainsKey) ?? "";
            if (n.Parent is not null)
            {
                Place(n, baseBp, n.Props);
                foreach (var (bp, _) in Breakpoints)
                {
                    var o = n.Bp.TryGetValue(bp, out var ex) ? ex : [];
                    if (Where(n, bp) is null || n.Parent is not null && Where(n.Parent, bp) is null) { if (!n.HiddenBase) o["visible"] = false; }
                    else
                    {
                        var at = new JsonObject();
                        Place(n, bp, at);
                        foreach (var p in new[] { "x", "y", "w", "h" })
                            if (Math.Abs((Num(at[p]) ?? 0) - (Num(n.Props[p]) ?? 0)) > 0.5 || n.HiddenBase) o[p] = at[p]!.DeepClone();
                        if (n.Type == "text" && n.At.TryGetValue(bp, out var tc)) TextDiff(n, tc, o);
                    }
                    if (o.Count > 0) n.Bp[bp] = o;
                }
            }
            if (n.Type != "frame" || n.Kids.Count < 2) continue;
            var s0 = StackOf(n, baseBp);
            if (s0 != null)
            {
                foreach (var (k, v) in StackProps(s0)) n.Props[k] = v!.DeepClone();
                foreach (var k in n.Kids.Where(k => k.Abs || k.Fixed is not null)) k.Props["absolute"] = true;
            }
            foreach (var (bp, _) in Breakpoints)
            {
                if (Where(n, bp) is null) continue;
                var s = StackOf(n, bp);
                var o = n.Bp.TryGetValue(bp, out var ex) ? ex : [];
                if (s0 != null && s == null) o["layout"] = "none";
                else if (s != null)
                {
                    var a = StackProps(s);
                    var b = s0 is null ? new JsonObject() : StackProps(s0);
                    foreach (var (k, v) in a) if (b[k]?.ToJsonString() != v!.ToJsonString()) o[k] = v.DeepClone();
                    if (s0 is null) foreach (var k in n.Kids.Where(k => k.Abs || k.Fixed is not null)) (k.Bp.TryGetValue(bp, out var ko) ? ko : k.Bp[bp] = [])["absolute"] = true;
                }
                if (o.Count > 0) n.Bp[bp] = o;
            }
        }
        // Single-line texts: Atelier's fonts measure a little differently from the browser's, so a label exactly as wide as
        // its words would wrap. Left-aligned ones (and any in a row) size themselves to their words; centred and right-aligned
        // ones get a little room on both sides or the left.
        static bool OneLine(JsonNode? h, JsonNode? fs, JsonNode? lh) => Num(h) is { } hh && Num(fs) is { } f && hh <= f * (Num(lh) ?? 1.3) * 1.45;
        foreach (var n in Walk(frame).Where(n => n.Type == "text"))
        {
            var row = n.Parent?.Props["layout"]?.ToString() == "row";
            var align = n.Props["textAlign"]?.ToString();
            if (OneLine(n.Props["h"], n.Props["fontSize"], n.Props["lineHeight"]))
            {
                if (row || align is null) n.Props["textSize"] = "auto-width";
                else Slack(n.Props, align);
            }
            foreach (var (_, o) in n.Bp)
            {
                if (o["w"] is null && o["h"] is null) continue;
                var one = OneLine(o["h"] ?? n.Props["h"], o["fontSize"] ?? n.Props["fontSize"], o["lineHeight"] ?? n.Props["lineHeight"]);
                var size = one && (row || (o["textAlign"]?.ToString() ?? align) is null) ? "auto-width" : "auto-height";
                if (size != n.Props["textSize"]?.ToString()) o["textSize"] = size;
                // Room for a centred or right-aligned label at this width. A text placed by auto layout has no x: only its width grows.
                if (one && size == "auto-height" && o["w"] != null)
                {
                    var x = o["x"] ?? n.Props["x"];
                    var t = new JsonObject { ["x"] = x?.DeepClone() ?? 0, ["w"] = o["w"]!.DeepClone() };
                    Slack(t, o["textAlign"]?.ToString() ?? align ?? "left");
                    if (x != null) o["x"] = t["x"]!.DeepClone();
                    o["w"] = t["w"]!.DeepClone();
                }
            }
        }
    }

    private static void Slack(JsonObject p, string align)
    {
        if (Num(p["w"]) is not { } w || Num(p["x"]) is not { } x) return;
        var extra = Math.Round(Math.Max(4, w * 0.08), 2);
        p["w"] = R(w + extra);
        p["x"] = R(align == "center" ? x - extra / 2 : align == "right" ? x - extra : x);
    }

    private void Place(N n, string bp, JsonObject into)
    {
        if (Where(n, bp) is not { } b) return;
        var p = n.Parent is null ? new Box(0, 0, 0, 0) : Where(n.Parent, bp) ?? new Box(0, 0, 0, 0);
        into["x"] = R(b.X - p.X);
        into["y"] = R(b.Y - p.Y);
        into["w"] = R(Math.Max(1, b.W));
        into["h"] = R(Math.Max(1, b.H));
    }

    private void TextDiff(N n, JsonObject c, JsonObject o)
    {
        var tmp = new N();
        Text(tmp, c);
        foreach (var p in new[] { "fontSize", "lineHeight", "letterSpacing", "textAlign" })
            if (tmp.Props[p]?.ToJsonString() != n.Props[p]?.ToJsonString()) o[p] = tmp.Props[p]?.DeepClone() ?? (p == "textAlign" ? "left" : 0);
    }

    // ------------------------------------------------------------------------------------------------ components
    private static string Sig(N n) => n.Type switch
    {
        "text" => "t",
        "image" => n.Shot != null ? "s" : "i",
        "vector" => "v",
        "rect" => "r",
        _ => "f" + (n.Props["layout"]?.ToString() ?? "") + "[" + string.Join(",", n.Kids.Select(Sig)) + "]",
    };

    private static int Size(N n) => 1 + n.Kids.Sum(Size);

    private List<N> Components(List<N> frames)
    {
        var made = new List<N>();
        var bySig = new Dictionary<string, N>();
        var taken = new HashSet<N>();

        // Headers, footers and navigation the pages share (or the one page has).
        var landmarks = frames.SelectMany(f => TopLandmarks(f)).GroupBy(x => x.Kind + "|" + Sig(x.Node)).ToList();
        foreach (var g in landmarks)
        {
            var list = g.Select(x => x.Node).ToList();
            if (list.Count < 2 && frames.Count > 1) continue;
            if (Size(list[0]) < 3) continue;
            var comp = MakeComponent(list, char.ToUpperInvariant(g.First().Kind[0]) + g.First().Kind[1..]);
            made.Add(comp);
            foreach (var n in list) foreach (var d in Walk(n)) taken.Add(d);
        }

        // Repeated siblings: cards, list items, buttons in a row.
        foreach (var frame in frames)
            foreach (var parent in Walk(frame).ToList())
            {
                if (parent.Type != "frame" || taken.Contains(parent)) continue;
                foreach (var g in parent.Kids.Where(k => k.Type == "frame" && !taken.Contains(k) && !k.HiddenBase).GroupBy(Sig))
                {
                    var list = g.ToList();
                    var size = Size(list[0]);
                    if (!(list.Count >= 3 && size >= 2 || list.Count >= 2 && size >= 4)) continue;
                    var first = Where(list[0], "")!.Value;
                    if (list.Any(x => Where(x, "") is not { } b || Math.Abs(b.W - first.W) > first.W * 0.2 + 2 || Math.Abs(b.H - first.H) > first.H * 0.35 + 2)) continue;
                    if (bySig.TryGetValue(g.Key, out var existing)) { foreach (var n in list) Instance(n, existing); }
                    else
                    {
                        var comp = MakeComponent(list, Title(list[0]));
                        bySig[g.Key] = comp;
                        made.Add(comp);
                    }
                    foreach (var n in list) foreach (var d in Walk(n)) taken.Add(d);
                }
            }
        return made;
    }

    private static IEnumerable<(string Kind, N Node)> TopLandmarks(N frame)
    {
        // Direct children of the page frame, or of one wrapper around everything.
        var level = frame.Kids.Count == 1 && frame.Kids[0].Type == "frame" ? frame.Kids[0].Kids : frame.Kids;
        foreach (var n in level.Where(n => n.Type == "frame"))
        {
            var kind = n.Tag == "header" || n.Role == "banner" ? "header" : n.Tag == "footer" || n.Role == "contentinfo" ? "footer" : n.Tag == "nav" || n.Role == "navigation" ? "navigation" : null;
            if (kind != null) yield return (kind, n);
        }
    }

    private string Title(N n)
    {
        var name = n.Props["name"]?.ToString() ?? "Item";
        var m = Regex.Match(name, @"\.([A-Za-z][\w-]*)");
        var word = m.Success ? m.Groups[1].Value : n.Tag is { Length: > 0 } t && t is not ("div" or "span") ? t : "Item";
        word = Regex.Replace(word, @"[-_]+", " ").Trim();
        return word.Length == 0 ? "Item" : char.ToUpperInvariant(word[0]) + word[1..];
    }

    /// <summary>The first node becomes the component (its layers move into it); every node, the first included, becomes an instance.</summary>
    private N MakeComponent(List<N> nodes, string name)
    {
        var master = nodes[0];
        var comp = new N { Id = NewId("wc"), Type = "component", Path = master.Path, Tag = master.Tag, Page = master.Page };
        foreach (var (k, v) in master.Props) if (k is not ("x" or "y" or "visible" or "absolute")) comp.Props[k] = v!.DeepClone();
        comp.Props["name"] = UniqueName(name);
        comp.At = master.At;
        comp.Kids = master.Kids.Select(k => Clone(k, comp)).ToList();
        // The component's own breakpoint changes are only size and layout (instances place themselves).
        foreach (var (bp, o) in master.Bp)
        {
            var c = new JsonObject();
            foreach (var (k, v) in o) if (k is not ("x" or "y" or "visible" or "absolute")) c[k] = v!.DeepClone();
            if (c.Count > 0) comp.Bp[bp] = c;
        }
        foreach (var n in nodes) Instance(n, comp);
        return comp;
    }

    private readonly HashSet<string> _names = [];
    private string UniqueName(string name)
    {
        var n = name;
        for (var i = 2; !_names.Add(n); i++) n = $"{name} {i}";
        return n;
    }

    private N Clone(N src, N parent)
    {
        var c = new N
        {
            Id = NewId("wl"), Type = src.Type, Path = src.Path, Tag = src.Tag, Role = src.Role, Parent = parent, At = src.At, Props = (JsonObject)src.Props.DeepClone(),
            Picture = src.Picture, Shot = src.Shot, Href = src.Href, HiddenBase = src.HiddenBase, Abs = src.Abs, Page = src.Page, Fixed = src.Fixed,
        };
        foreach (var (bp, o) in src.Bp) c.Bp[bp] = (JsonObject)o.DeepClone();
        c.Kids = src.Kids.Select(k => Clone(k, c)).ToList();
        return c;
    }

    /// <summary>Turns a node into an instance of the component, with what differs from it as overrides.</summary>
    private void Instance(N n, N comp)
    {
        var overrides = new JsonObject();
        void Diff(N mine, N theirs, string path)
        {
            var key = path.Length == 0 ? theirs.Id : path;
            var d = new JsonObject();
            foreach (var p in OverrideProps)
            {
                var a = mine.Props[p]?.ToJsonString();
                var b = theirs.Props[p]?.ToJsonString();
                if (a != b && (a != null || p == "visible")) d[p] = mine.Props[p]?.DeepClone() ?? (p == "visible" ? true : null);
            }
            if (d.Count > 0) overrides[key] = d;
            if (mine.Picture != null && mine.Picture != theirs.Picture) _out.PictureOverrides.Add((n.Id, key, mine.Picture, false));
            if (mine.Shot != null && mine.Shot != theirs.Shot) _out.PictureOverrides.Add((n.Id, key, mine.Shot, true));
            if (mine.Href != theirs.Href && mine.Href != null) _instanceLinks.Add((n, key, mine.Href));
            for (var i = 0; i < Math.Min(mine.Kids.Count, theirs.Kids.Count); i++) Diff(mine.Kids[i], theirs.Kids[i], (path.Length == 0 ? "" : path + "/") + theirs.Kids[i].Id);
        }
        for (var i = 0; i < Math.Min(n.Kids.Count, comp.Kids.Count); i++) Diff(n.Kids[i], comp.Kids[i], comp.Kids[i].Id);
        n.Type = "instance";
        n.ComponentId = comp.Id;
        n.Kids = [];
        n.Picture = null; n.Shot = null;
        foreach (var p in n.Props.Select(kv => kv.Key).ToList())
            if (p is not ("name" or "x" or "y" or "w" or "h" or "visible" or "absolute")) n.Props.Remove(p);
        n.Props["name"] = comp.Props["name"]!.ToString();
        foreach (var (bp, o) in n.Bp.ToList())
        {
            foreach (var p in o.Select(kv => kv.Key).ToList()) if (p is not ("x" or "y" or "w" or "h" or "visible" or "absolute")) o.Remove(p);
            if (o.Count == 0) n.Bp.Remove(bp);
        }
        // Every breakpoint gets the instance's own size, so the component's isn't used for it.
        foreach (var (bp, _) in Breakpoints)
        {
            var o = n.Bp.TryGetValue(bp, out var ex) ? ex : n.Bp[bp] = [];
            o["w"] ??= n.Props["w"]?.DeepClone();
            o["h"] ??= n.Props["h"]?.DeepClone();
        }
        if (overrides.Count > 0) n.Overrides = overrides;
    }

    private readonly List<(N Instance, string Path, string Href)> _instanceLinks = [];

    // ------------------------------------------------------------------------------------------------ tokens
    private readonly List<JsonObject> _tokenNodes = [];

    private void Tokens(List<N> roots)
    {
        var all = roots.SelectMany(Walk).Where(n => n.Type != "instance").ToList();
        var colours = new Dictionary<string, double>();
        var textColours = new Dictionary<string, double>();
        var bgColours = new Dictionary<string, double>();
        foreach (var n in all)
        {
            if (n.Props["fill"] is JsonObject f && f["gradient"] is null && f["opacity"] is null && f["color"]?.ToString() is { } c)
            {
                var weight = n.Type == "text" ? Math.Max(1, (n.Props["text"]?.ToString().Length ?? 1)) : Math.Sqrt((Num(n.Props["w"]) ?? 1) * (Num(n.Props["h"]) ?? 1));
                colours[c] = colours.GetValueOrDefault(c) + weight;
                if (n.Type == "text") textColours[c] = textColours.GetValueOrDefault(c) + weight; else bgColours[c] = bgColours.GetValueOrDefault(c) + weight;
            }
            if (n.Props["stroke"]?["color"]?.ToString() is { } s) colours[s] = colours.GetValueOrDefault(s) + 1;
        }
        var colourList = colours.OrderByDescending(kv => kv.Value).Select(kv => kv.Key).Take(16).ToList();
        if (colourList.Count == 0) return;

        var names = new Dictionary<string, string>();
        void Name(string? colour, string name) { if (colour != null && !names.ContainsKey(colour) && !names.ContainsValue(name)) names[colour] = name; }
        string? Top(Dictionary<string, double> d, Func<string, bool> ok) => d.Where(kv => ok(kv.Key) && !names.ContainsKey(kv.Key)).OrderByDescending(kv => kv.Value).Select(kv => kv.Key).FirstOrDefault();
        var strokes = all.Select(n => n.Props["stroke"]?["color"]?.ToString()).Where(c => c != null).GroupBy(c => c!).ToDictionary(g => g.Key, g => (double)g.Count());
        Name(roots.Where(r => r.Parent is null).Select(r => r.Props["fill"]?["color"]?.ToString()).FirstOrDefault(c => c != null), "Background");
        Name(Top(textColours, c => Lightness(c) < 0.5), "Text");
        Name(Top(textColours, c => Lightness(c) >= 0.7), "Text on dark");
        Name(Top(bgColours, c => Saturation(c) > 0.25 && Lightness(c) < 0.85), "Brand");
        Name(Top(colours, c => Saturation(c) > 0.5 && Lightness(c) is > 0.3 and < 0.8), "Accent");
        Name(Top(strokes, _ => true), "Border");
        Name(Top(bgColours, c => Lightness(c) > 0.85), "Surface");
        Name(Top(textColours, _ => true), "Text muted");
        var i = 1;
        foreach (var c in colourList) if (!names.ContainsKey(c)) names[c] = $"Colour {i++}";

        var sizes = all.Where(n => n.Type == "text").GroupBy(n => Num(n.Props["fontSize"]) ?? 16).Where(g => g.Count() >= 1).Select(g => g.Key).OrderBy(x => x).ToList();
        var gaps = all.Where(n => Num(n.Props["gap"]) is > 0).GroupBy(n => Num(n.Props["gap"])!.Value).Where(g => g.Count() >= 2).Select(g => g.Key).OrderBy(x => x).ToList();
        var radii = all.Where(n => Num(n.Props["radius"]) is > 0 and < 500).GroupBy(n => Num(n.Props["radius"])!.Value).Where(g => g.Count() >= 2).Select(g => g.Key).OrderBy(x => x).ToList();

        const string col = "wtokens", mode = "m-default";
        _tokenNodes.Add(new JsonObject { ["id"] = col, ["type"] = "collection", ["parent"] = "root", ["name"] = "Site tokens", ["modeList"] = new JsonArray(new JsonObject { ["id"] = mode, ["name"] = "Default" }) });
        var varOf = new Dictionary<string, string>();
        string Var(string kind, string name, JsonNode value)
        {
            var id = NewId("wv");
            _tokenNodes.Add(new JsonObject { ["id"] = id, ["type"] = "variable", ["parent"] = col, ["name"] = name, ["kind"] = kind, ["values"] = new JsonObject { [mode] = value } });
            return id;
        }
        foreach (var c in colourList.OrderBy(c => names[c].StartsWith("Colour", StringComparison.Ordinal)).ThenBy(c => colourList.IndexOf(c))) varOf["c" + c] = Var("color", "Colour/" + names[c], c);
        var sizeNames = TypeScale(sizes);
        foreach (var s in sizes) varOf["s" + Fmt(s)] = Var("number", "Text size/" + sizeNames[s], s);
        foreach (var g in gaps) varOf["g" + Fmt(g)] = Var("number", $"Space/{Fmt(g)}", g);
        foreach (var r in radii) varOf["r" + Fmt(r)] = Var("number", $"Radius/{Fmt(r)}", r);
        _out.Variables = _tokenNodes.Count - 1;

        // Layers use them: their fill, text size, gap and corner radius follow the variables. Not where an instance changes
        // the value (a bound variable would win over the instance's own value).
        var overridden = roots.SelectMany(Walk).Where(n => n.Overrides != null)
            .SelectMany(n => n.Overrides!.Select(kv => (Layer: kv.Key.Split('/')[^1], Props: (kv.Value as JsonObject)?.Select(p => p.Key) ?? [])))
            .SelectMany(x => x.Props.Select(p => x.Layer + "|" + p)).ToHashSet();
        foreach (var n in all)
        {
            bool Free(string prop) => !overridden.Contains(n.Id + "|" + prop) && !n.Bp.Values.Any(o => o[prop] != null);
            var vars = new JsonObject();
            if (n.Props["fill"] is JsonObject f && f["gradient"] is null && f["opacity"] is null && varOf.TryGetValue("c" + f["color"], out var fv) && Free("fill")) vars["fill"] = fv;
            if (n.Props["stroke"]?["color"]?.ToString() is { } sc && varOf.TryGetValue("c" + sc, out var sv) && Free("stroke")) vars["stroke"] = sv;
            if (Num(n.Props["fontSize"]) is { } fs && varOf.TryGetValue("s" + Fmt(fs), out var tv) && Free("fontSize")) vars["fontSize"] = tv;
            if (Num(n.Props["gap"]) is { } g && varOf.TryGetValue("g" + Fmt(g), out var gv) && Free("gap")) vars["gap"] = gv;
            if (Num(n.Props["radius"]) is { } r && varOf.TryGetValue("r" + Fmt(r), out var rv) && Free("radius")) vars["radius"] = rv;
            if (vars.Count > 0) n.Props["vars"] = vars;
        }
    }

    private static Dictionary<double, string> TypeScale(List<double> sizes)
    {
        var d = new Dictionary<double, string>();
        if (sizes.Count == 0) return d;
        // The most common body size is "Body"; smaller ones S, XS…; larger ones L, XL, 2XL…
        var body = sizes.OrderBy(s => Math.Abs(s - 16)).First();
        var smaller = sizes.Where(s => s < body).OrderByDescending(s => s).ToList();
        var larger = sizes.Where(s => s > body).OrderBy(s => s).ToList();
        d[body] = "Body";
        for (var i = 0; i < smaller.Count; i++) d[smaller[i]] = i == 0 ? "S" : i == 1 ? "XS" : $"{i}XS";
        for (var i = 0; i < larger.Count; i++) d[larger[i]] = i == 0 ? "L" : i == 1 ? "XL" : $"{i}XL";
        return d;
    }

    private void EmitTokens()
    {
        foreach (var t in _tokenNodes)
        {
            t["key"] = NextKey(t["parent"]!.ToString());
            _out.Nodes.Add(t);
        }
    }

    // ------------------------------------------------------------------------------------------------ links and fonts
    private void Links(IEnumerable<N> roots)
    {
        var frameOf = _frames.ToDictionary(f => Normal(f.Url), f => f.Frame.Id);
        foreach (var n in roots.SelectMany(Walk))
            if (n.Href != null && frameOf.TryGetValue(Normal(n.Href), out var to) && n.Type != "component")
                n.Props["onClick"] = new JsonObject { ["to"] = to, ["transition"] = "dissolve", ["duration"] = 200 };
        foreach (var (inst, path, href) in _instanceLinks)
            if (frameOf.TryGetValue(Normal(href), out var to))
                ((inst.Overrides ??= [])[path] ??= new JsonObject())!.AsObject()["onClick"] = new JsonObject { ["to"] = to, ["transition"] = "dissolve", ["duration"] = 200 };
    }

    public static string Normal(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var u)) return url;
        var path = u.AbsolutePath.TrimEnd('/');
        foreach (var index in new[] { "/index.html", "/index.htm", "/default.aspx", "/index.php" })
            if (path.EndsWith(index, StringComparison.OrdinalIgnoreCase)) path = path[..^index.Length];
        return (u.Host.StartsWith("www.", StringComparison.OrdinalIgnoreCase) ? u.Host[4..] : u.Host).ToLowerInvariant() + path + u.Query;
    }

    private void Fonts(IReadOnlyList<WebsitePage> pages, IEnumerable<N> components)
    {
        // The families the design's texts use: on the pages and in the components made from them (a shared header or footer).
        var used = _frames.Select(f => f.Frame).Concat(components).SelectMany(Walk).Select(n => n.Props["fontFamily"]?.ToString()).Where(s => s != null)
            .Select(s => s!.Split(',')[0].Trim().Trim('"', '\'')).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var seen = new HashSet<string>();
        foreach (var f in pages.SelectMany(p => p.Captures.Values).SelectMany(c => (c["fonts"] as JsonArray ?? []).OfType<JsonObject>()))
        {
            var family = Str(f["family"]) ?? "";
            if (!used.Contains(family)) continue;
            var weight = int.TryParse((Str(f["weight"]) ?? "400").Split(' ')[0], out var w) ? w : Str(f["weight"]) == "bold" ? 700 : 400;
            var style = Str(f["style"]) == "italic" ? "italic" : "normal";
            var src = (f["src"] as JsonArray ?? []).OfType<JsonObject>().OrderBy(s => Str(s["format"]) switch { "woff2" => 0, "woff" => 1, "truetype" => 2, "opentype" => 3, _ => 4 }).FirstOrDefault();
            if (src is null || Str(src["url"]) is not { } url) continue;
            if (seen.Add($"{family}|{weight}|{style}")) _out.Fonts.Add(new WebFont(family, Math.Clamp(weight, 100, 900), style, url, Str(src["format"]) ?? ""));
        }
        var missing = used.Where(fam => !_out.Fonts.Any(f => f.Family.Equals(fam, StringComparison.OrdinalIgnoreCase))
            && !SystemFonts.Contains(fam)).ToList();
        if (missing.Count > 0) _out.Warnings.Add($"Fonts the site uses that it doesn't serve itself (they may come from a font service): {string.Join(", ", missing.Take(8))}. Add them under Brand fonts if you have them.");
    }

    private static readonly HashSet<string> SystemFonts = new(StringComparer.OrdinalIgnoreCase)
    {
        "Arial", "Helvetica", "Helvetica Neue", "Verdana", "Tahoma", "Trebuchet MS", "Georgia", "Times New Roman", "Times", "Courier New", "Courier",
        "system-ui", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "Roboto", "sans-serif", "serif", "monospace", "ui-sans-serif", "ui-serif", "ui-monospace",
    };

    // ------------------------------------------------------------------------------------------------ emitting
    private void Emit(N n, string parent)
    {
        var node = new JsonObject { ["id"] = n.Id, ["type"] = n.Type, ["parent"] = parent, ["key"] = NextKey(parent) };
        foreach (var (k, v) in n.Props) node[k] = v?.DeepClone();
        if (n.ComponentId != null) node["componentId"] = n.ComponentId;
        if (n.Overrides != null) node["overrides"] = n.Overrides.DeepClone();
        if (n.Bp.Count > 0)
        {
            var bp = new JsonObject();
            foreach (var (k, o) in n.Bp) if (o.Count > 0) bp[k] = o.DeepClone();
            if (bp.Count > 0) node["bp"] = bp;
        }
        if (n.Type == "image" && n.Props["name"] is null) node["name"] = "Image";
        _out.Nodes.Add(node);
        if (n.Picture != null) _out.Images[n.Id] = n.Picture;
        if (n.Shot != null) _out.Shots[n.Id] = n.Shot;
        foreach (var k in n.Kids) Emit(k, n.Id);
    }

    // ------------------------------------------------------------------------------------------------ CSS values
    private static readonly HashSet<string> BlendModes = ["multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn",
        "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity"];

    /// <summary>rgb()/rgba()/color(srgb …) as an Atelier paint ({color, opacity?}); null when clear or unreadable.</summary>
    public static JsonObject? Color(string? css)
    {
        if (ParseColor(css) is not { } c || c.A < 0.01) return null;
        var o = new JsonObject { ["color"] = Hex(c.R, c.G, c.B) };
        if (c.A < 0.999) o["opacity"] = Math.Round(c.A, 3);
        return o;
    }

    private static (double R, double G, double B, double A)? ParseColor(string? css)
    {
        if (string.IsNullOrWhiteSpace(css)) return null;
        css = css.Trim();
        var m = Regex.Match(css, @"^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$");
        if (m.Success) return (D(m.Groups[1].Value), D(m.Groups[2].Value), D(m.Groups[3].Value), Alpha(m.Groups[4].Value));
        m = Regex.Match(css, @"^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*/\s*([\d.]+%?))?\s*\)$");
        if (m.Success) return (D(m.Groups[1].Value) * 255, D(m.Groups[2].Value) * 255, D(m.Groups[3].Value) * 255, Alpha(m.Groups[4].Value));
        m = Regex.Match(css, "^#([0-9a-fA-F]{6})$");
        if (m.Success) return (System.Convert.ToInt32(m.Groups[1].Value[..2], 16), System.Convert.ToInt32(m.Groups[1].Value[2..4], 16), System.Convert.ToInt32(m.Groups[1].Value[4..], 16), 1);
        return null;
        static double Alpha(string s) => s.Length == 0 ? 1 : s.EndsWith('%') ? D(s[..^1]) / 100 : D(s);
    }

    private static string Hex(double r, double g, double b) =>
        $"#{(int)Math.Clamp(Math.Round(r), 0, 255):x2}{(int)Math.Clamp(Math.Round(g), 0, 255):x2}{(int)Math.Clamp(Math.Round(b), 0, 255):x2}";

    private static string HexA(string css)
    {
        var c = ParseColor(css) ?? (0, 0, 0, 1);
        var hex = Hex(c.R, c.G, c.B);
        return c.A >= 0.999 ? hex : hex + ((int)Math.Round(Math.Clamp(c.A, 0, 1) * 255)).ToString("x2", CultureInfo.InvariantCulture);
    }

    private static (double R, double G, double B) Rgb(string hex) =>
        (System.Convert.ToInt32(hex[1..3], 16) / 255.0, System.Convert.ToInt32(hex[3..5], 16) / 255.0, System.Convert.ToInt32(hex[5..7], 16) / 255.0);
    private static double Lightness(string hex) { var (r, g, b) = Rgb(hex); return (Math.Max(r, Math.Max(g, b)) + Math.Min(r, Math.Min(g, b))) / 2; }
    private static double Saturation(string hex)
    {
        var (r, g, b) = Rgb(hex);
        var max = Math.Max(r, Math.Max(g, b)); var min = Math.Min(r, Math.Min(g, b));
        var l = (max + min) / 2;
        return max - min < 1e-9 ? 0 : (max - min) / (1 - Math.Abs(2 * l - 1));
    }

    /// <summary>Splits on commas that aren't inside parentheses.</summary>
    private static List<string> SplitTop(string s)
    {
        var parts = new List<string>();
        var depth = 0; var start = 0;
        for (var i = 0; i < s.Length; i++)
        {
            if (s[i] == '(') depth++;
            else if (s[i] == ')') depth--;
            else if (s[i] == ',' && depth == 0) { parts.Add(s[start..i].Trim()); start = i + 1; }
        }
        parts.Add(s[start..].Trim());
        return parts;
    }

    /// <summary>box-shadow → Atelier effects (drop and inner shadows).</summary>
    public static JsonArray? Shadows(string css)
    {
        var fx = new JsonArray();
        foreach (var part in SplitTop(css))
        {
            var colour = Regex.Match(part, @"(rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-fA-F]{6})");
            var rest = colour.Success ? part.Remove(colour.Index, colour.Length) : part;
            var inset = Regex.IsMatch(rest, @"\binset\b");
            var nums = Regex.Matches(rest, @"-?[\d.]+(?=px|\b)").Select(m => D(m.Value)).ToList();
            if (nums.Count < 2) continue;
            var c = colour.Success ? HexA(colour.Value) : "#00000040";
            if (c.Length == 9 && c.EndsWith("00", StringComparison.Ordinal)) continue;
            var sh = new JsonObject { ["type"] = inset ? "inner" : "drop", ["x"] = R(nums[0]), ["y"] = R(nums[1]), ["blur"] = R(nums.ElementAtOrDefault(2)), ["color"] = c };
            if (nums.Count > 3 && nums[3] != 0) sh["spread"] = R(nums[3]);
            fx.Add(sh);
        }
        return fx.Count > 0 ? fx : null;
    }

    /// <summary>The first linear or radial gradient of a background-image as an Atelier paint.</summary>
    public static JsonObject? Gradient(string css)
    {
        var layer = SplitTop(css)[0];
        var m = Regex.Match(layer, @"^(repeating-)?(linear|radial)-gradient\((.*)\)$", RegexOptions.Singleline);
        if (!m.Success || m.Groups[1].Success && m.Groups[1].Length > 0) return null;
        var args = SplitTop(m.Groups[3].Value);
        double angle = 180;
        var linear = m.Groups[2].Value == "linear";
        if (args.Count > 0 && ParseColor(Regex.Replace(args[0], @"\s+-?[\d.]+(%|px)?$", "")) is null)
        {
            var first = args[0];
            if (linear)
            {
                var deg = Regex.Match(first, @"^(-?[\d.]+)deg$");
                if (deg.Success) angle = D(deg.Groups[1].Value);
                else if (first.StartsWith("to ", StringComparison.Ordinal))
                    angle = first[3..].Trim() switch
                    {
                        "top" => 0, "right" => 90, "bottom" => 180, "left" => 270, "top right" or "right top" => 45, "bottom right" or "right bottom" => 135,
                        "bottom left" or "left bottom" => 225, "top left" or "left top" => 315, _ => 180,
                    };
                else return null;
            }
            args = args.Skip(1).ToList();
        }
        var stops = new List<(double? Pos, string Color)>();
        foreach (var a in args)
        {
            var cm = Regex.Match(a, @"^(rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-fA-F]{6})\s*(-?[\d.]+%)?");
            if (!cm.Success) return null;
            stops.Add((cm.Groups[2].Success ? D(cm.Groups[2].Value.TrimEnd('%')) / 100 : null, HexA(cm.Groups[1].Value)));
        }
        if (stops.Count < 2) return null;
        var list = new JsonArray();
        for (var i = 0; i < stops.Count; i++)
            list.Add(new JsonObject { ["pos"] = Math.Round(Math.Clamp(stops[i].Pos ?? (double)i / (stops.Count - 1), 0, 1), 4), ["color"] = stops[i].Color });
        var grad = new JsonObject { ["type"] = linear ? "linear" : "radial", ["stops"] = list };
        if (linear) grad["angle"] = Math.Round((angle % 360 + 360) % 360, 2);
        return new JsonObject { ["color"] = stops[0].Color[..7], ["gradient"] = grad };
    }

    // ------------------------------------------------------------------------------------------------ helpers
    private static IEnumerable<N> Walk(N n) { yield return n; foreach (var k in n.Kids) foreach (var d in Walk(k)) yield return d; }
    private static IEnumerable<JsonObject> Kids(JsonObject n) => ((n["children"] as JsonArray) ?? []).OfType<JsonObject>();
    private static IEnumerable<JsonObject> All(JsonObject? n)
    {
        if (n is null) yield break;
        yield return n;
        foreach (var k in Kids(n)) foreach (var d in All(k)) yield return d;
    }
    private static string? Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
    private static double? Num(JsonNode? n) => n is JsonValue v ? v.TryGetValue<double>(out var d) ? d : v.TryGetValue<int>(out var i) ? i : v.TryGetValue<long>(out var l) ? l : null : null;
    private static double D(string s) => double.Parse(s, CultureInfo.InvariantCulture);
    private static double R(double v) => Math.Round(v, 2);
    private static string Fmt(double v) => v.ToString("0.##", CultureInfo.InvariantCulture);
    private static string Clip(string s, int max) => s.Length <= max ? s : s[..(max - 1)] + "…";
    private static string ShortTitle(string title)
    {
        // "About – Harbor Health" → "About" (the site's name after a separator is the same on every page).
        var parts = Regex.Split(title, @"\s+[|–—·-]\s+");
        return parts[0].Trim().Length > 0 ? parts[0].Trim() : title;
    }
}
