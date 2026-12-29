using System.Text.Json.Nodes;
using Atelier.Core;
using Xunit;

namespace Atelier.Tests;

public class FontTests
{
    private static byte[] Woff2() => [.. "wOF2"u8.ToArray(), .. new byte[60]];

    [Fact]
    public void Font_files_are_known_by_their_bytes_and_names_are_safe_for_css()
    {
        Assert.Equal("woff2", BrandFont.Sniff(Woff2()));
        Assert.Equal("woff", BrandFont.Sniff([.. "wOFF"u8.ToArray(), .. new byte[20]]));
        Assert.Equal("opentype", BrandFont.Sniff([.. "OTTO"u8.ToArray(), .. new byte[20]]));
        Assert.Equal("truetype", BrandFont.Sniff([0, 1, 0, 0, .. new byte[20]]));
        Assert.Null(BrandFont.Sniff([.. "<svg"u8.ToArray(), .. new byte[20]]));
        Assert.Null(BrandFont.Sniff([1, 2]));
        Assert.Equal("Brand Sans", BrandFont.CleanFamily("  Brand   Sans "));
        Assert.Equal("Søren Grotesk", BrandFont.CleanFamily("Søren Grotesk"));
        Assert.Null(BrandFont.CleanFamily("Evil\"; } body { x"));
        Assert.Null(BrandFont.CleanFamily(""));
        var f = new BrandFont { Family = "Brand Sans", Weight = 700, Style = "italic", Format = "woff2" };
        Assert.Equal("@font-face{font-family:\"Brand Sans\";src:url(\"/f.woff2\") format(\"woff2\");font-weight:700;font-style:italic;font-display:swap}", f.FontFace("/f.woff2"));
    }

    [Fact]
    public async Task Libraries_list_the_brand_fonts_their_components_use_and_serve_them_over_mcp()
    {
        var folder = Path.Combine(Path.GetTempPath(), "atelier-fonts-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        try
        {
            var user = new User { UserName = "kay", FullName = "Kay", Role = Roles.Admin };
            await store.SaveUserAsync(user);
            var bold = new BrandFont { Family = "Brand Sans", Weight = 700, Format = "woff2", Data = Woff2(), Bytes = 64 };
            var regular = new BrandFont { Family = "Brand Sans", Weight = 400, Format = "woff2", Data = Woff2(), Bytes = 64 };
            var unused = new BrandFont { Family = "Other Serif", Weight = 400, Format = "woff2", Data = Woff2(), Bytes = 64 };
            foreach (var f in new[] { bold, regular, unused }) await store.SaveFontAsync(f);
            var listed = await store.ListFontsAsync();
            Assert.Equal(3, listed.Count);
            Assert.All(listed, f => Assert.Empty(f.Data));            // lists carry no files
            Assert.Equal(64, (await store.GetFontAsync(bold.Id))!.Data.Length);

            var file = new DesignFile { Name = "Brand" };
            await store.SaveFileAsync(file);
            var body = (JsonObject)JsonNode.Parse("""
                { "format": 3, "components": [ { "id": "c1", "key": "hero", "name": "Hero", "html": "<h1>{{text:title}}</h1>",
                  "css": ".atl-hero{font-family:\"Brand Sans\", system-ui, sans-serif;font-weight:700}",
                  "fields": [ { "key": "title", "name": "Title", "type": "text", "default": "Hi" } ] } ],
                  "tokens": { "collections": [], "css": "" }, "fonts": [ { "id": "made-up" } ] }
                """)!;
            await new LibraryService(store).PublishAsync(file.Id, user, body);

            var mcp = new AtelierMcpServer(store);
            async Task<JsonObject> Call(string tool, object args)
            {
                var msg = JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(new { jsonrpc = "2.0", id = 1, method = "tools/call", @params = new { name = tool, arguments = args } }));
                return (JsonObject)(await mcp.HandleAsync(msg, user, default))!["result"]!;
            }
            // Worked out from the CSS (what the editor sent is ignored): both Brand Sans faces, not Other Serif.
            var fonts = (await Call("get_tokens", new { fileId = file.Id.ToString() }))["structuredContent"]!["fonts"]!.AsArray();
            Assert.Equal(["400", "700"], fonts.Select(f => f!["weight"]!.ToString()).OrderBy(x => x).ToList());
            Assert.All(fonts, f => Assert.Equal("font/woff2", f!["mimeType"]!.ToString()));
            Assert.Equal(2, (await Call("get_library", new { fileId = file.Id.ToString() }))["structuredContent"]!["fonts"]!.AsArray().Count);

            var got = await Call("get_font", new { fileId = file.Id.ToString(), fontId = bold.Id.ToString() });
            Assert.False(got["isError"]!.GetValue<bool>());
            Assert.Equal(Convert.ToBase64String(Woff2()), got["content"]![0]!["resource"]!["blob"]!.ToString());
            Assert.Equal("font/woff2", got["content"]![0]!["resource"]!["mimeType"]!.ToString());
            Assert.True((await Call("get_font", new { fileId = file.Id.ToString(), fontId = unused.Id.ToString() }))["isError"]!.GetValue<bool>());

            await store.DeleteFontAsync(bold.Id);
            Assert.Null(await store.GetFontAsync(bold.Id));
            Assert.True((await Call("get_font", new { fileId = file.Id.ToString(), fontId = bold.Id.ToString() }))["isError"]!.GetValue<bool>());
        }
        finally { Directory.Delete(folder, true); }
    }
}
