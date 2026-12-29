using System.Text.Json.Nodes;
using Atelier.Core;
using Xunit;

namespace Atelier.Tests;

public class McpTests
{
    private static async Task<(FileStore Store, string Folder, User User, DesignFile File)> SetupAsync()
    {
        var folder = Path.Combine(Path.GetTempPath(), "atelier-mcp-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        var user = new User { UserName = "kay", FullName = "Kay" };
        await store.SaveUserAsync(user);
        var file = new DesignFile { Name = "Brand" };
        await store.SaveFileAsync(file);
        return (store, folder, user, file);
    }

    private static JsonObject Library(Guid assetId) => (JsonObject)JsonNode.Parse($$$"""
        { "format": 1,
          "components": [ { "id": "c1", "key": "button", "name": "Button", "html": "<a class=\"atl-button\" href=\"{{href:link}}\">{{text:label}}</a>", "css": ".atl-button{color:var(--brand-primary)}",
                            "fields": [ { "key": "label", "name": "Label", "type": "text", "default": "Go" }, { "key": "link", "name": "Link", "type": "link", "default": "" } ],
                            "previewAssetId": "{{{assetId}}}" } ],
          "tokens": { "collections": [ { "id": "k", "name": "Brand", "modes": [ { "id": "m", "name": "Default", "slug": "default" } ], "variables": [] } ], "css": ":root{}" } }
        """)!;

    private static async Task<JsonObject> CallAsync(AtelierMcpServer mcp, User user, string tool, object args)
    {
        var msg = JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(new { jsonrpc = "2.0", id = 1, method = "tools/call", @params = new { name = tool, arguments = args } }));
        var reply = await mcp.HandleAsync(msg, user, default);
        return (JsonObject)reply!["result"]!;
    }

    [Fact]
    public async Task Tokens_are_hashed_and_expire()
    {
        var (store, folder, user, _) = await SetupAsync();
        try
        {
            var svc = new AccessTokenService(store);
            var (t, secret) = await svc.CreateAsync(user, "Keystone", null);
            Assert.StartsWith("atk_", secret);
            Assert.DoesNotContain(secret, File.ReadAllText(Path.Combine(folder, "tokens.json")));
            Assert.Equal(user.Id, (await svc.ValidateAsync(secret))!.Value.User.Id);
            Assert.Null(await svc.ValidateAsync(secret + "x"));
            t.ExpiresUtc = DateTime.UtcNow.AddMinutes(-1);
            await store.SaveTokenAsync(t);
            Assert.Null(await svc.ValidateAsync(secret));
            Assert.Throws<ArgumentException>(() => svc.CreateAsync(user, " ", null).GetAwaiter().GetResult());
        }
        finally { Directory.Delete(folder, true); }
    }

    [Fact]
    public async Task Published_libraries_are_versioned_and_readable_over_mcp()
    {
        var (store, folder, user, file) = await SetupAsync();
        try
        {
            var asset = new Asset { FileId = file.Id, Data = [1, 2, 3] };
            await store.SaveAssetAsync(asset);
            var other = new Asset { FileId = file.Id, Data = [9] };
            await store.SaveAssetAsync(other);
            var libs = new LibraryService(store);
            Assert.Equal(1, (await libs.PublishAsync(file.Id, user, Library(asset.Id))).Version);
            Assert.Equal(2, (await libs.PublishAsync(file.Id, user, Library(asset.Id))).Version);
            var bad = Library(asset.Id);
            bad["components"]![0]!["fields"]![0]!["type"] = "video";
            Assert.Throws<ArgumentException>(() => libs.PublishAsync(file.Id, user, bad).GetAwaiter().GetResult());

            var mcp = new AtelierMcpServer(store);
            var init = await mcp.HandleAsync(JsonNode.Parse("""{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}"""), user, default);
            Assert.Equal("atelier", init!["result"]!["serverInfo"]!["name"]!.GetValue<string>());
            Assert.Null(await mcp.HandleAsync(JsonNode.Parse("""{"jsonrpc":"2.0","method":"notifications/initialized"}"""), user, default));

            var files = await CallAsync(mcp, user, "list_files", new { });
            Assert.Equal(2, files["structuredContent"]!["files"]![0]!["library"]!["version"]!.GetValue<int>());
            var lib = await CallAsync(mcp, user, "get_library", new { fileId = file.Id.ToString() });
            Assert.Null(lib["structuredContent"]!["components"]![0]!["html"]);
            Assert.Equal("Button", lib["structuredContent"]!["components"]![0]!["name"]!.GetValue<string>());
            var comp = await CallAsync(mcp, user, "get_component", new { fileId = file.Id.ToString(), componentId = "c1" });
            Assert.Contains("{{text:label}}", comp["structuredContent"]!["html"]!.GetValue<string>());
            var tokens = await CallAsync(mcp, user, "get_tokens", new { fileId = file.Id.ToString() });
            Assert.Equal("Brand", tokens["structuredContent"]!["collections"]![0]!["name"]!.GetValue<string>());
            var img = await CallAsync(mcp, user, "get_asset", new { assetId = asset.Id.ToString() });
            Assert.Equal("AQID", img["content"]![0]!["data"]!.GetValue<string>());
            // An image the library doesn't use isn't served.
            Assert.True((await CallAsync(mcp, user, "get_asset", new { assetId = other.Id.ToString() }))["isError"]!.GetValue<bool>());
            Assert.True((await CallAsync(mcp, user, "get_library", new { fileId = Guid.NewGuid().ToString() }))["isError"]!.GetValue<bool>());
            var list = await mcp.HandleAsync(JsonNode.Parse("""{"jsonrpc":"2.0","id":2,"method":"tools/list"}"""), user, default);
            Assert.Equal(5, list!["result"]!["tools"]!.AsArray().Count);
        }
        finally { Directory.Delete(folder, true); }
    }

    [Fact]
    public async Task Lists_slots_and_variant_sets_are_published_and_summarised()
    {
        var (store, folder, user, file) = await SetupAsync();
        try
        {
            var asset = new Asset { FileId = file.Id, Data = [1] };
            await store.SaveAssetAsync(asset);
            var libs = new LibraryService(store);
            var lib = Library(asset.Id);
            var c = lib["components"]![0]!.AsObject();
            c["variants"] = JsonNode.Parse("""[ { "key": "primary", "name": "Primary", "html": "<a></a>" }, { "key": "ghost", "name": "Ghost", "html": "<a></a>" } ]""");
            c["slots"] = JsonNode.Parse("""[ { "key": "content", "name": "Content" } ]""");
            c["fields"]!.AsArray().Add(JsonNode.Parse("""{ "key": "cards", "name": "Cards", "type": "list", "default": "", "itemFields": [ { "key": "title", "name": "Title", "type": "text", "default": "" } ], "items": [ { "title": { "default": "One" } } ] }"""));
            await libs.PublishAsync(file.Id, user, lib);

            var mcp = new AtelierMcpServer(store);
            var summary = (await CallAsync(mcp, user, "get_library", new { fileId = file.Id.ToString() }))["structuredContent"]!["components"]![0]!;
            Assert.Equal("Ghost", summary["variants"]![1]!["name"]!.GetValue<string>());
            Assert.Null(summary["variants"]![1]!["html"]);
            var comp = (await CallAsync(mcp, user, "get_component", new { fileId = file.Id.ToString(), componentId = "c1" }))["structuredContent"]!;
            Assert.Equal("<a></a>", comp["variants"]![0]!["html"]!.GetValue<string>());
            Assert.Equal("One", comp["fields"]![2]!["items"]![0]!["title"]!["default"]!.GetValue<string>());

            var nested = Library(asset.Id);
            nested["components"]![0]!["fields"]!.AsArray().Add(JsonNode.Parse("""{ "key": "l", "type": "list", "itemFields": [ { "key": "x", "type": "list" } ] }"""));
            Assert.Throws<ArgumentException>(() => libs.PublishAsync(file.Id, user, nested).GetAwaiter().GetResult());
            var noHtml = Library(asset.Id);
            noHtml["components"]![0]!["variants"] = JsonNode.Parse("""[ { "key": "a", "name": "A" } ]""");
            Assert.Throws<ArgumentException>(() => libs.PublishAsync(file.Id, user, noHtml).GetAwaiter().GetResult());
        }
        finally { Directory.Delete(folder, true); }
    }
}
