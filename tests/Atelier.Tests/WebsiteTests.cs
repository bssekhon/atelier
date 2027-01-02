using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Atelier.Core;
using Atelier.Server;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Atelier.Tests;

public class WebsiteTests
{
    [Fact]
    public async Task Private_and_local_addresses_are_refused()
    {
        foreach (var u in new[] { "http://127.0.0.1/", "http://10.1.2.3/", "http://192.168.0.10:8080/x", "http://169.254.169.254/latest/meta-data", "http://[::1]/", "http://localhost:5000/",
                     "http://intranet/", "http://printer.local/", "file:///etc/passwd", "ftp://example.com/", "http://user:pw@example.com/", "http://172.20.0.1/", "http://100.64.0.1/" })
            Assert.NotNull(await AddressGuard.RefuseAsync(new Uri(u), false, default));
        Assert.Null(await AddressGuard.RefuseAsync(new Uri("http://93.184.215.14/"), false, default));
        Assert.Null(await AddressGuard.RefuseAsync(new Uri("http://127.0.0.1/"), true, default));
        Assert.Equal("https://example.com/", WebsiteImportService.Parse("example.com")!.AbsoluteUri);
        Assert.Null(WebsiteImportService.Parse("javascript:alert(1)"));
        Assert.Equal(WebsiteConverter.Normal("https://www.example.com/about/index.html"), WebsiteConverter.Normal("https://example.com/about/"));
    }

    [Fact]
    public void Css_values_become_paints_and_effects()
    {
        Assert.Equal("#0b3d5c", WebsiteConverter.Color("rgb(11, 61, 92)")!["color"]!.ToString());
        Assert.Equal(0.5, WebsiteConverter.Color("rgba(0, 0, 0, 0.5)")!["opacity"]!.GetValue<double>());
        Assert.Null(WebsiteConverter.Color("rgba(0, 0, 0, 0)"));
        Assert.Equal("#ff8000", WebsiteConverter.Color("color(srgb 1 0.5 0)")!["color"]!.ToString());
        var fx = WebsiteConverter.Shadows("rgba(0, 0, 0, 0.08) 0px 4px 12px 0px, rgb(255, 0, 0) 1px 2px 3px 4px inset")!;
        Assert.Equal("drop", fx[0]!["type"]!.ToString());
        Assert.Equal(12, fx[0]!["blur"]!.GetValue<double>());
        Assert.Equal("#00000014", fx[0]!["color"]!.ToString());
        Assert.Equal("inner", fx[1]!["type"]!.ToString());
        Assert.Equal(4, fx[1]!["spread"]!.GetValue<double>());
        var g = WebsiteConverter.Gradient("linear-gradient(90deg, rgb(255, 0, 0) 0%, rgba(0, 0, 255, 0.5) 100%)")!;
        Assert.Equal(90, g["gradient"]!["angle"]!.GetValue<double>());
        Assert.Equal("#0000ff80", g["gradient"]!["stops"]![1]!["color"]!.ToString());
        Assert.Equal(135, WebsiteConverter.Gradient("linear-gradient(to right bottom, rgb(0, 0, 0), rgb(255, 255, 255))")!["gradient"]!["angle"]!.GetValue<double>());
        Assert.Equal("radial", WebsiteConverter.Gradient("radial-gradient(rgb(0, 0, 0), rgb(255, 255, 255))")!["gradient"]!["type"]!.ToString());
    }

    // ------------------------------------------------------------------------------------------------ converter
    private static JsonObject T(string p, double x, double y, double w, double h, string text, double size = 16, string color = "rgb(31, 41, 51)", string? href = null) => new()
    {
        ["k"] = "text", ["p"] = p, ["x"] = x, ["y"] = y, ["w"] = w, ["h"] = h, ["text"] = text, ["href"] = href,
        ["font"] = new JsonObject { ["family"] = "Brand Sans", ["stack"] = "\"Brand Sans\", Arial, sans-serif", ["size"] = size, ["weight"] = 400, ["lh"] = size * 1.5, ["color"] = color, ["align"] = "start" },
    };

    private static JsonObject B(string p, string tag, double x, double y, double w, double h, string? bg, params JsonObject[] kids)
    {
        var o = new JsonObject { ["k"] = "box", ["p"] = p, ["tag"] = tag, ["name"] = tag, ["x"] = x, ["y"] = y, ["w"] = w, ["h"] = h, ["children"] = new JsonArray(kids) };
        if (bg != null) o["bg"] = bg;
        return o;
    }

    /// <summary>A page like a real site at one width: a header with a nav, three cards in a row (a column on mobile), a footer.</summary>
    private static JsonObject Capture(string title, int width, string active)
    {
        var mobile = width < 700;
        var pad = width >= 1000 ? 40 : 24;
        var header = B("body/header0", "header", 0, 0, width, 70, "rgb(11, 61, 92)",
            T("body/header0/div0", pad, 22, 160, 26, "Harbor Health", 22, "rgb(255, 255, 255)"),
            mobile ? new JsonObject { ["k"] = "shot", ["p"] = "body/header0/svg2", ["name"] = "svg.menu", ["x"] = width - 48, ["y"] = 21, ["w"] = 28, ["h"] = 28 }
                   : B("body/header0/nav1", "nav", width - pad - 300, 24, 300, 22, null,
                       T("body/header0/nav1/a0", width - pad - 300, 24, 50, 22, "Home", 16, active == "home" ? "rgb(255, 209, 102)" : "rgb(255, 255, 255)", "https://harbor.example/"),
                       T("body/header0/nav1/a1", width - pad - 222, 24, 70, 22, "Services", 16, active == "services" ? "rgb(255, 209, 102)" : "rgb(255, 255, 255)", "https://harbor.example/services"),
                       T("body/header0/nav1/a2", width - pad - 124, 24, 50, 22, "About", 16, "rgb(255, 255, 255)", "https://harbor.example/about")));
        JsonObject Card(int i)
        {
            double cw = mobile ? width - 2 * pad : (width - 2 * pad - 48) / 3.0;
            double x = mobile ? pad : pad + i * (cw + 24), y = mobile ? 134 + i * 344 : 134;
            var card = B($"body/main1/section0/div{i}", "div", x, y, cw, 320, "rgb(255, 255, 255)",
                new JsonObject { ["k"] = "img", ["p"] = $"body/main1/section0/div{i}/img0", ["x"] = x, ["y"] = y, ["w"] = cw, ["h"] = 200, ["src"] = $"https://harbor.example/card{i}.jpg", ["alt"] = $"Card {i}", ["fit"] = "fill" },
                T($"body/main1/section0/div{i}/div1/h30", x + 20, y + 220, cw - 40, 33, $"Card title {i}", 22, "rgb(11, 61, 92)"),
                T($"body/main1/section0/div{i}/div1/p1", x + 20, y + 261, cw - 40, 48, $"Card text {i}", 16));
            card["name"] = "div.card";
            card["radius"] = 12;
            card["borders"] = new JsonArray(new[] { "top", "right", "bottom", "left" }.Select(s => (JsonNode)new JsonObject { ["side"] = s, ["w"] = 1, ["color"] = "rgb(217, 226, 236)" }).ToArray());
            card["shadow"] = "rgba(0, 0, 0, 0.08) 0px 4px 12px 0px";
            card["clip"] = true;
            return card;
        }
        var cardsH = mobile ? 3 * 320 + 2 * 24 + 128 : 448;
        var section = B("body/main1/section0", "section", 0, 70, width, cardsH, null, Card(0), Card(1), Card(2));
        section["flex"] = new JsonObject { ["dir"] = mobile ? "column" : "row", ["justify"] = "normal" };
        var main = B("body/main1", "main", 0, 70, width, cardsH, null, section);
        var footer = B("body/footer2", "footer", 0, 70 + cardsH, width, 90, "rgb(16, 42, 67)", T("body/footer2/span0", pad, 70 + cardsH + 34, 200, 21, "© 2027 Harbor Health", 14, "rgb(188, 204, 220)"));
        if (width < 1000)
        {
            // Below desktop: a "call us" bar with a centred line, in a box that isn't there at desktop width.
            var call = T("body/footer2/div1/span0", pad, 70 + cardsH + 62, width - 2 * pad, 21, "Call us: 555 0100", 14, "rgb(255, 255, 255)");
            call["font"]!["align"] = "center";
            footer["children"]!.AsArray().Add(B("body/footer2/div1", "div", pad, 70 + cardsH + 60, width - 2 * pad, 25, "rgb(31, 111, 139)", call));
        }
        var root = B("body", "body", 0, 0, width, 70 + cardsH + 90, null, header, main, footer);
        return new JsonObject { ["title"] = title + " – Harbor Health", ["width"] = width, ["height"] = 70 + cardsH + 90, ["bg"] = "rgb(255, 255, 255)", ["root"] = root, ["fonts"] = new JsonArray(
            new JsonObject { ["family"] = "Brand Sans", ["weight"] = "400", ["style"] = "normal", ["src"] = new JsonArray(new JsonObject { ["url"] = "https://harbor.example/brand.woff2", ["format"] = "woff2" }) }) };
    }

    private static WebsitePage Page(string url, string title, string active)
    {
        var p = new WebsitePage { Url = url, Title = title + " – Harbor Health" };
        p.Captures[""] = Capture(title, 1440, active);
        p.Captures["tablet"] = Capture(title, 768, active);
        p.Captures["mobile"] = Capture(title, 375, active);
        return p;
    }

    [Fact]
    public void Pages_become_responsive_frames_with_components_tokens_and_links()
    {
        var conv = new WebsiteConverter().Convert([Page("https://harbor.example/", "Home", "home"), Page("https://harbor.example/services", "Services", "services")]);
        var doc = new Document();
        doc.Nodes[Document.RootId] = new JsonObject { ["id"] = Document.RootId, ["type"] = NodeTypes.Root, ["name"] = "Test" };
        doc.Apply(new JsonArray(conv.Nodes.Select(n => (JsonNode)new JsonObject { ["op"] = "create", ["node"] = n.DeepClone() }).ToArray()));
        var nodes = doc.Nodes.Values.ToList();
        JsonObject? Named(string name, string? type = null) => nodes.FirstOrDefault(n => n["name"]?.ToString() == name && (type is null || n["type"]?.ToString() == type));

        // Pages in order, then the components page; one responsive frame each.
        var pages = nodes.Where(n => n["type"]?.ToString() == "page").OrderBy(n => n["key"]!.ToString(), StringComparer.Ordinal).Select(n => n["name"]!.ToString()).ToList();
        Assert.Equal(["Home", "Services", "Components"], pages);
        var frame = doc.Get("wp1f")!;
        Assert.True(frame["responsive"]!.GetValue<bool>());
        Assert.Equal(1440, frame["w"]!.GetValue<double>());
        Assert.Equal(1296, frame["bp"]!["mobile"]!["h"]!.GetValue<double>());

        // The header is shared by both pages: one component, an instance on each page; the active link differs.
        var header = Named("Header", "component")!;
        var instances = nodes.Where(n => n["type"]?.ToString() == "instance" && n["componentId"]?.ToString() == header["id"]!.ToString()).ToList();
        Assert.Equal(2, instances.Count);
        var services = instances.First(i => doc.Get(i["parent"]!.ToString())!["id"]!.ToString() == "wp2f");
        Assert.Contains(services["overrides"]!.AsObject(), kv => kv.Value!["fill"]?["color"]?.ToString() == "#ffd166");
        // The menu button only shows on mobile; the nav is hidden there.
        var menu = nodes.First(n => n["name"]?.ToString() == "svg.menu" || n["cmsType"]?.ToString() == "none" && n["parent"]?.ToString() == header["id"]!.ToString());
        Assert.False(menu["visible"]!.GetValue<bool>());
        Assert.True(menu["bp"]!["mobile"]!["visible"]!.GetValue<bool>());
        Assert.Single(conv.Shots);

        // The three cards: a component (with its picture) and instances whose texts and pictures are their own.
        var card = Named("Card", "component")!;
        var cards = nodes.Where(n => n["componentId"]?.ToString() == card["id"]!.ToString()).ToList();
        Assert.Equal(6, cards.Count);
        Assert.Contains(conv.PictureOverrides, o => o.Source == "https://harbor.example/card1.jpg");
        Assert.Equal(12, card["radius"]!.GetValue<double>());
        Assert.Equal("drop", card["effects"]![0]!["type"]!.ToString());

        // The cards' row is auto layout, a column on mobile.
        var row = doc.Get(cards[0]["parent"]!.ToString())!;
        Assert.Equal("row", row["layout"]!.ToString());
        Assert.Equal(24, row["gap"]!.GetValue<double>());
        Assert.Equal(40, row["padL"]!.GetValue<double>());
        Assert.Equal(24, row["bp"]!["tablet"]!["padL"]!.GetValue<double>());
        Assert.Equal("column", row["bp"]!["mobile"]!["layout"]!.ToString());

        // Tokens: colours, text sizes; layers use them.
        var colours = nodes.Where(n => n["type"]?.ToString() == "variable" && n["kind"]?.ToString() == "color").Select(n => n["name"]!.ToString()).ToList();
        Assert.Contains("Colour/Text", colours);
        Assert.Contains("Colour/Background", colours);
        Assert.Contains(nodes, n => n["type"]?.ToString() == "variable" && n["name"]?.ToString() == "Text size/Body");
        Assert.Contains(nodes, n => n["vars"]?["fill"] is not null);

        // A text in a box that only shows below desktop width: placed at the width it first shows at, resized at the next.
        var callUs = nodes.First(n => n["type"]?.ToString() == "text" && n["text"]?.ToString() == "Call us: 555 0100" && doc.Get(n["parent"]!.ToString())?["visible"]?.GetValue<bool>() == false);
        // Placed from the tablet width it first shows at (720 wide, with room on both sides for a centred line), resized on mobile.
        Assert.Equal((-28.8, 2d, 777.6), (callUs["x"]!.GetValue<double>(), callUs["y"]!.GetValue<double>(), callUs["w"]!.GetValue<double>()));
        Assert.Equal((-41.88, 353.16), (callUs["bp"]!["mobile"]!["x"]!.GetValue<double>(), callUs["bp"]!["mobile"]!["w"]!.GetValue<double>()));

        // Links between imported pages are prototype clicks; the site's font is listed.
        Assert.Contains(nodes, n => n["overrides"]?.AsObject().Any(kv => kv.Value?["onClick"]?["to"]?.ToString() == "wp2f") == true
            || n["onClick"]?["to"]?.ToString() == "wp2f");
        Assert.Equal("Brand Sans", Assert.Single(conv.Fonts).Family);
    }

    // ------------------------------------------------------------------------------------------------ a real browser
    private sealed class Http : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(20) };
    }

    private static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");

    private const string Css = """
        * { box-sizing: border-box; }
        body { margin: 0; font-family: Arial, sans-serif; color: #1f2933; background: #fff; }
        header { display: flex; align-items: center; justify-content: space-between; padding: 16px 40px; background: #0b3d5c; color: #fff; }
        header nav { display: flex; gap: 28px; } header nav a { color: #fff; text-decoration: none; } header nav a.active { color: #ffd166; }
        .menu { display: none; }
        .hero { padding: 80px 40px; background: linear-gradient(90deg, #0b3d5c, #1f6f8b); color: #fff; }
        .hero h1 { font-size: 48px; margin: 0; }
        .cards { display: flex; gap: 24px; padding: 48px 40px; }
        .card { flex: 1; border: 1px solid #d9e2ec; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,.08); }
        .card img { width: 100%; height: 160px; display: block; object-fit: cover; }
        .card h3 { margin: 16px 20px 8px; } .card p { margin: 0 20px 20px; }
        .ic { display: block; margin: 16px 20px 0; color: #1f6f8b; } .logo { display: flex; align-items: center; gap: 8px; }
        footer { background: #102a43; color: #bcccdc; padding: 24px 40px; }
        .cta { display: flex; flex-direction: column; gap: 12px; padding: 40px; text-align: center; background: #f0f4f8; }
        .cta h2 { margin: 0; font-size: 28px; } .cta p { margin: 0; }
        #cookie-banner { position: fixed; bottom: 0; left: 0; right: 0; background: #000; color: #fff; padding: 20px; }
        @media (max-width: 767px) { .cards { flex-direction: column; } header nav { display: none; } .menu { display: block; } }
        """;

    private static string Icon(string d) =>
        $"<svg class=\"ic\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"{d}\"/></svg>";

    private static string Html(string title, string active, string h1) => $$"""
        <!doctype html><html lang="en"><head><meta charset="utf-8"><title>{{title}} – Harbor Health</title><link rel="stylesheet" href="/style.css"></head>
        <body><header><div class="logo"><svg class="mark" width="32" height="32" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#ffd166"/><rect x="5" y="5" width="6" height="6" fill="#0b3d5c" transform="rotate(45 8 8)"/></svg><span>Harbor Health</span></div>
        <nav><a href="/" {{(active == "home" ? "class=active" : "")}}>Home</a><a href="/services" {{(active == "services" ? "class=active" : "")}}>Services</a><a href="/about">About</a></nav>
        <svg class="menu" width="28" height="28"><rect y="6" width="28" height="3" fill="#fff"/><rect y="13" width="28" height="3" fill="#fff"/></svg></header>
        <main><section class="hero"><h1>{{h1}}</h1></section>
        <section class="cards">
        <div class="card"><img src="/a.png" alt="A">{{Icon("M5 12l5 5L20 7")}}<h3>Primary care</h3><p>Check-ups for the whole family.</p></div>
        <div class="card"><img src="/b.png" alt="B">{{Icon("M12 21C5 15 3 12 3 8.5A4.5 4.5 0 0 1 12 6a4.5 4.5 0 0 1 9 2.5c0 3.5-2 6.5-9 12.5z")}}<h3>Heart health</h3><p>Same-week appointments.</p></div>
        <div class="card"><img src="/a.png" alt="C">{{Icon("M5 12l5 5L20 7")}}<h3>Children</h3><p>Newborns to teens.</p></div>
        </section>
        <section class="cta"><h2>Book a visit today</h2><p>Call us or book online.</p></section></main><footer>© 2027 Harbor Health <svg class="badge" width="20" height="20"><defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient></defs><rect width="20" height="20" fill="url(#g)"/></svg></footer>
        <img src="http://169.254.169.254/latest/meta-data" alt="" width="1" height="1">
        <div id="cookie-banner">We use cookies.</div></body></html>
        """;

    [Fact]
    public async Task A_site_is_imported_with_a_real_browser()
    {
        if (ChromeBrowserFactory.FindBrowser("") is null) return;   // no Chrome, Edge or Chromium here
        var port = 18000 + Random.Shared.Next(1000);
        using var listener = new HttpListener();
        listener.Prefixes.Add($"http://127.0.0.1:{port}/");
        listener.Start();
        var serving = Task.Run(async () =>
        {
            while (listener.IsListening)
            {
                HttpListenerContext ctx;
                try { ctx = await listener.GetContextAsync(); } catch { return; }
                var path = ctx.Request.Url!.AbsolutePath;
                var (type, body) = path switch
                {
                    "/" => ("text/html", Encoding.UTF8.GetBytes(Html("Home", "home", "Healthcare close to home"))),
                    "/services" => ("text/html", Encoding.UTF8.GetBytes(Html("Services", "services", "Our services"))),
                    "/about" => ("text/html", Encoding.UTF8.GetBytes(Html("About", "", "About us"))),
                    "/style.css" => ("text/css", Encoding.UTF8.GetBytes(Css)),
                    "/a.png" or "/b.png" => ("image/png", Png),
                    _ => ("text/plain", Array.Empty<byte>()),
                };
                ctx.Response.StatusCode = body.Length == 0 ? 404 : 200;
                ctx.Response.ContentType = type;
                await ctx.Response.OutputStream.WriteAsync(body);
                ctx.Response.Close();
            }
        });

        var folder = Path.Combine(Path.GetTempPath(), "atelier-web-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        try
        {
            var user = new User { UserName = "dee", FullName = "Dee", Role = Roles.Designer };
            await store.SaveUserAsync(user);
            IConfiguration Config(bool allow) => new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Atelier:Website:AllowPrivateAddresses"] = allow ? "true" : "false" }).Build();
            var strict = new WebsiteImportService(store, new ChromeBrowserFactory(Config(false), NullLogger<ChromeBrowserFactory>.Instance), new Http(), Config(false), NullLogger<WebsiteImportService>.Instance);
            var e = await Assert.ThrowsAsync<ApiException>(() => strict.ImportAsync(user, $"http://127.0.0.1:{port}/", 3, null, false, null));
            Assert.Contains("private", e.Message);

            var cfg = Config(true);
            var svc = new WebsiteImportService(store, new ChromeBrowserFactory(cfg, NullLogger<ChromeBrowserFactory>.Instance), new Http(), cfg, NullLogger<WebsiteImportService>.Instance);
            var r = await svc.ImportAsync(user, $"http://127.0.0.1:{port}/", 3, null, false, null);
            Assert.Equal(3, r.Pages);
            Assert.Equal("Harbor Health", r.File.Name);
            var rooms = new RoomManager(store, NullLogger<RoomManager>.Instance);
            var json = await rooms.ReadJsonAsync(r.File.Id);
            if (Environment.GetEnvironmentVariable("ATELIER_DUMP") is { Length: > 0 } dump) await File.WriteAllTextAsync(dump, json);
            var doc = Document.FromJson(json);
            var nodes = doc.Nodes.Values.ToList();
            Assert.Contains(nodes, n => n["type"]?.ToString() == "component" && n["name"]?.ToString() == "Header");
            Assert.Contains(nodes, n => n["type"]?.ToString() == "component" && n["name"]?.ToString() == "Card");
            Assert.Contains(nodes, n => n["text"]?.ToString() == "Healthcare close to home");
            Assert.DoesNotContain(nodes, n => n["text"]?.ToString()?.Contains("cookies") == true);
            Assert.Contains(nodes, n => n["fill"]?["gradient"] is not null);
            Assert.Contains(nodes, n => n["type"]?.ToString() == "image" && n["assetId"] is not null);
            Assert.Contains(nodes, n => n["layout"]?.ToString() == "row" && n["bp"]?["mobile"]?["layout"]?.ToString() == "column");
            Assert.True(r.Images >= 2);   // the pictures (one stored once) and the gradient badge

            // Inline SVGs: drawn as vectors where Atelier can; the gradient badge stays a picture.
            var vectors = nodes.Where(n => n["type"]?.ToString() == "vector").ToList();
            var check = vectors.First(n => n["stroke"]?["color"]?.ToString() == "#1f6f8b");
            Assert.Equal(("round", "round", 2.0, 24.0), (check["strokeCap"]!.ToString(), check["strokeJoin"]!.ToString(), check["stroke"]!["width"]!.GetValue<double>(), check["w"]!.GetValue<double>()));
            Assert.Null(check["fill"]);
            var mark = vectors.Where(n => n["fill"]?["color"]?.ToString() is "#ffd166" or "#0b3d5c").ToList();
            Assert.True(mark.Select(n => n["parent"]!.ToString()).Distinct().Count() < mark.Count);                 // one Icon frame, two shapes
            var diamond = mark.First(n => n["fill"]!["color"]!.ToString() == "#0b3d5c");
            Assert.Equal(32.0, diamond["vw"]!.GetValue<double>());                                                   // drawn in the SVG's own box
            // rotate(45) was applied: the square's top corner is at (8, 8 − 3√2) in the viewBox, (16, 7.51) in pixels.
            var nums = System.Text.RegularExpressions.Regex.Matches(diamond["path"]!.ToString(), @"-?\d+(\.\d+)?").Select(m => double.Parse(m.Value, System.Globalization.CultureInfo.InvariantCulture)).ToList();
            Assert.Contains(Enumerable.Range(0, nums.Count / 2), i => Math.Abs(nums[2 * i] - 16) < 0.05 && Math.Abs(nums[2 * i + 1] - 7.51) < 0.05);
            var menu = vectors.First(n => n["fill"]?["color"]?.ToString() == "#ffffff");
            Assert.Equal(2, menu["path"]!.ToString().Count(ch => ch == 'M'));                                        // two bars with one paint: one path
            Assert.Contains(nodes, n => n["overrides"] is JsonObject o && o.Any(kv => kv.Value?["path"] is not null)); // the heart card's own icon
        }
        finally
        {
            listener.Stop();
            await serving;
            try { Directory.Delete(folder, true); } catch (IOException) { }
        }
    }
}
