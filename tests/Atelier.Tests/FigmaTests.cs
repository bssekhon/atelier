using System.Text.Json.Nodes;
using Atelier.Core;
using Atelier.Server;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Atelier.Tests;

public class FigmaTests
{
    /// <summary>A Figma file as GET /v1/files/:key returns it (the parts the importer reads).</summary>
    public static JsonObject File(string title = "Welcome", bool about = true) => (JsonObject)JsonNode.Parse($$$"""
        { "name": "Acme website", "version": "123456", "lastModified": "2026-12-01T10:00:00Z",
          "document": { "id": "0:0", "type": "DOCUMENT", "children": [
            { "id": "0:1", "type": "CANVAS", "name": "Home", "backgroundColor": { "r": 0.9, "g": 0.9, "b": 0.9, "a": 1 },
              "flowStartingPoints": [ { "nodeId": "1:2", "name": "Flow 1" } ],
              "children": [
                { "id": "1:2", "type": "FRAME", "name": "Desktop", "absoluteBoundingBox": { "x": 0, "y": 0, "width": 1440, "height": 900 },
                  "fills": [ { "type": "SOLID", "color": { "r": 1, "g": 1, "b": 1, "a": 1 } } ], "clipsContent": true,
                  "layoutMode": "VERTICAL", "itemSpacing": 24, "paddingTop": 40, "paddingLeft": 40, "paddingRight": 40, "paddingBottom": 40,
                  "counterAxisAlignItems": "CENTER", "explicitVariableModes": { "VariableCollectionId:1:0": "1:1" },
                  "children": [
                    { "id": "1:3", "type": "TEXT", "name": "Title", "characters": "{{{title}}}", "absoluteBoundingBox": { "x": 600, "y": 40, "width": 240, "height": 58 },
                      "style": { "fontFamily": "Inter", "fontWeight": 700, "fontSize": 48, "lineHeightPx": 57.6, "lineHeightUnit": "PIXELS", "textAlignHorizontal": "CENTER", "textAutoResize": "WIDTH_AND_HEIGHT" },
                      "fills": [ { "type": "SOLID", "color": { "r": 0, "g": 0.2, "b": 0.4, "a": 1 } } ],
                      "boundVariables": { "fills": [ { "type": "VARIABLE_ALIAS", "id": "VariableID:1:1" } ] } },
                    { "id": "1:4", "type": "RECTANGLE", "name": "Hero image", "absoluteBoundingBox": { "x": 40, "y": 122, "width": 1360, "height": 400 },
                      "fills": [ { "type": "IMAGE", "imageRef": "ref1", "scaleMode": "FILL" } ], "cornerRadius": 12, "layoutSizingHorizontal": "FILL" },
                    { "id": "1:5", "type": "VECTOR", "name": "Logo", "absoluteBoundingBox": { "x": 40, "y": 540, "width": 32, "height": 32 },
                      "absoluteRenderBounds": { "x": 40, "y": 540, "width": 32, "height": 32 }, "fills": [ { "type": "SOLID", "color": { "r": 0, "g": 0, "b": 0, "a": 1 } } ] },
                    { "id": "1:6", "type": "INSTANCE", "name": "Sign up button", "componentId": "2:2", "absoluteBoundingBox": { "x": 600, "y": 600, "width": 120, "height": 44 },
                      "interactions": [ { "trigger": { "type": "ON_CLICK" }, "actions": [ { "type": "NODE", "destinationId": "1:9", "navigation": "NAVIGATE", "transition": { "type": "DISSOLVE", "duration": 0.3 } } ] } ],
                      "children": [ { "id": "I1:6;2:3", "type": "TEXT", "name": "Label", "characters": "Sign up", "style": { "fontFamily": "Inter", "fontSize": 16 },
                                      "fills": [ { "type": "SOLID", "color": { "r": 1, "g": 1, "b": 1, "a": 1 } } ], "absoluteBoundingBox": { "x": 616, "y": 610, "width": 88, "height": 24 } } ] },
                    { "id": "1:7", "type": "INSTANCE", "name": "Library badge", "componentId": "99:1", "absoluteBoundingBox": { "x": 40, "y": 700, "width": 60, "height": 20 },
                      "children": [ { "id": "I1:7;99:2", "type": "RECTANGLE", "name": "Shape", "fills": [ { "type": "SOLID", "color": { "r": 1, "g": 0, "b": 0, "a": 1 } } ], "absoluteBoundingBox": { "x": 40, "y": 700, "width": 60, "height": 20 } } ] },
                    { "id": "1:8", "type": "RECTANGLE", "name": "Tilted", "rotation": 0.5, "absoluteBoundingBox": { "x": 200, "y": 700, "width": 50, "height": 50 }, "fills": [ { "type": "SOLID", "color": { "r": 0, "g": 0, "b": 1, "a": 1 } } ] }
                  ] }{{{(about ? """, { "id": "1:9", "type": "FRAME", "name": "About", "absoluteBoundingBox": { "x": 1600, "y": 0, "width": 1440, "height": 900 }, "fills": [] }""" : "")}}}
              ] },
            { "id": "0:2", "type": "CANVAS", "name": "Components", "backgroundColor": { "r": 1, "g": 1, "b": 1, "a": 1 }, "children": [
                { "id": "2:1", "type": "COMPONENT_SET", "name": "Button", "absoluteBoundingBox": { "x": 0, "y": 0, "width": 300, "height": 120 }, "fills": [], "children": [
                    { "id": "2:2", "type": "COMPONENT", "name": "Type=Primary, Size=Large", "absoluteBoundingBox": { "x": 20, "y": 20, "width": 120, "height": 44 },
                      "layoutMode": "HORIZONTAL", "paddingLeft": 16, "paddingRight": 16, "paddingTop": 10, "paddingBottom": 10, "cornerRadius": 8,
                      "fills": [ { "type": "SOLID", "color": { "r": 0, "g": 0.27, "b": 0.5, "a": 1 } } ], "layoutSizingHorizontal": "HUG", "layoutSizingVertical": "HUG",
                      "children": [ { "id": "2:3", "type": "TEXT", "name": "Label", "characters": "Go", "style": { "fontFamily": "Inter", "fontSize": 16 },
                                      "fills": [ { "type": "SOLID", "color": { "r": 1, "g": 1, "b": 1, "a": 1 } } ], "absoluteBoundingBox": { "x": 36, "y": 30, "width": 88, "height": 24 } } ] },
                    { "id": "2:4", "type": "COMPONENT", "name": "Type=Ghost, Size=Large", "absoluteBoundingBox": { "x": 160, "y": 20, "width": 120, "height": 44 },
                      "strokes": [ { "type": "SOLID", "color": { "r": 0, "g": 0.27, "b": 0.5, "a": 1 } } ], "strokeWeight": 2, "fills": [],
                      "children": [ { "id": "2:5", "type": "TEXT", "name": "Label", "characters": "Go", "style": { "fontFamily": "Inter", "fontSize": 16 }, "absoluteBoundingBox": { "x": 176, "y": 30, "width": 88, "height": 24 } } ] }
                ] } ] } ] } }
        """)!;

    /// <summary>GET /v1/files/:key/variables/local.</summary>
    public static JsonObject Variables() => (JsonObject)JsonNode.Parse("""
        { "status": 200, "error": false, "meta": {
          "variableCollections": { "VariableCollectionId:1:0": { "id": "VariableCollectionId:1:0", "name": "Brand", "defaultModeId": "1:0",
              "modes": [ { "modeId": "1:0", "name": "Light" }, { "modeId": "1:1", "name": "Dark" } ] } },
          "variables": {
            "VariableID:1:1": { "id": "VariableID:1:1", "name": "text/primary", "variableCollectionId": "VariableCollectionId:1:0", "resolvedType": "COLOR",
              "valuesByMode": { "1:0": { "r": 0, "g": 0.2, "b": 0.4, "a": 1 }, "1:1": { "type": "VARIABLE_ALIAS", "id": "VariableID:1:2" } } },
            "VariableID:1:2": { "id": "VariableID:1:2", "name": "surface", "variableCollectionId": "VariableCollectionId:1:0", "resolvedType": "COLOR",
              "valuesByMode": { "1:0": { "r": 1, "g": 1, "b": 1, "a": 1 }, "1:1": { "r": 1, "g": 1, "b": 1, "a": 0.5 } } },
            "VariableID:1:3": { "id": "VariableID:1:3", "name": "radius", "variableCollectionId": "VariableCollectionId:1:0", "resolvedType": "FLOAT", "valuesByMode": { "1:0": 8, "1:1": 8 } },
            "VariableID:1:4": { "id": "VariableID:1:4", "name": "show", "variableCollectionId": "VariableCollectionId:1:0", "resolvedType": "BOOLEAN", "valuesByMode": { "1:0": true } } } } }
        """)!;

    private static JsonObject N(FigmaConversion c, string figmaId) => c.Nodes.Single(n => n["id"]!.ToString() == FigmaConverter.Id(figmaId));

    [Fact]
    public void Converts_pages_layers_components_instances_and_variables()
    {
        Assert.Equal("AbCdEf123456", FigmaLinks.KeyOf("https://www.figma.com/design/AbCdEf123456/Acme-website?node-id=1-2"));
        Assert.Equal("AbCdEf123456", FigmaLinks.KeyOf("https://figma.com/file/AbCdEf123456/x"));
        Assert.Null(FigmaLinks.KeyOf("https://example.com/design/AbCdEf123456"));

        var c = new FigmaConverter().Convert(File(), Variables());
        Assert.Equal("Acme website", c.Name);
        var home = N(c, "0:1");
        Assert.Equal(("page", "Home", "#e6e6e6", "fg-1:2"), (home["type"]!.ToString(), home["name"]!.ToString(), home["fill"]!["color"]!.ToString(), home["startFrame"]!.ToString()));

        var desktop = N(c, "1:2");
        Assert.Equal(("frame", "column", 24.0, 40.0, "center", true), (desktop["type"]!.ToString(), desktop["layout"]!.ToString(), desktop["gap"]!.GetValue<double>(), desktop["padT"]!.GetValue<double>(), desktop["align"]!.ToString(), desktop["clip"]!.GetValue<bool>()));
        Assert.Equal("m1:1", desktop["modes"]![FigmaConverter.Id("VariableCollectionId:1:0")]!.ToString());

        var title = N(c, "1:3");
        Assert.Equal(("text", "Welcome", "\"Inter\", system-ui, sans-serif", 48.0, 700, 1.2, "center", "auto-width"),
            (title["type"]!.ToString(), title["text"]!.ToString(), title["fontFamily"]!.ToString(), title["fontSize"]!.GetValue<double>(), title["fontWeight"]!.GetValue<int>(),
             title["lineHeight"]!.GetValue<double>(), title["textAlign"]!.ToString(), title["textSize"]!.ToString()));
        Assert.Equal((600.0, 40.0), (title["x"]!.GetValue<double>(), title["y"]!.GetValue<double>()));
        Assert.Equal(FigmaConverter.Id("VariableID:1:1"), title["vars"]!["fill"]!.ToString());

        var hero = N(c, "1:4");
        Assert.Equal(("image", "fill", "fill", 12.0), (hero["type"]!.ToString(), hero["fit"]!.ToString(), hero["sizeX"]!.ToString(), hero["radius"]!.GetValue<double>()));
        Assert.Equal("ref1", c.ImageFills[hero["id"]!.ToString()]);

        // Vectors and rotated layers: pictures Figma renders, fixed (not content fields).
        Assert.Equal("1:5", c.Renders[FigmaConverter.Id("1:5")]);
        Assert.Equal("1:8", c.Renders[FigmaConverter.Id("1:8")]);
        Assert.Equal("none", N(c, "1:5")["cmsType"]!.ToString());

        // Component set → variant set; instance with its override and prototype link; a library instance → plain layers.
        var primary = N(c, "2:2");
        Assert.Equal(("component", "Button / Primary, Large", "Button", "Primary, Large", "row", "hug"),
            (primary["type"]!.ToString(), primary["name"]!.ToString(), primary["variantSet"]!.ToString(), primary["variantName"]!.ToString(), primary["layout"]!.ToString(), primary["sizeX"]!.ToString()));
        Assert.Equal("#004580", primary["fill"]!["color"]!.ToString());
        Assert.Equal(2.0, N(c, "2:4")["stroke"]!["width"]!.GetValue<double>());
        var inst = N(c, "1:6");
        Assert.Equal(("instance", "fg-2:2"), (inst["type"]!.ToString(), inst["componentId"]!.ToString()));
        Assert.Equal("""{"fg-2:3":{"text":"Sign up"}}""", inst["overrides"]!.ToJsonString());
        Assert.Equal("""{"to":"fg-1:9","transition":"dissolve","duration":300}""", inst["onClick"]!.ToJsonString());
        Assert.Equal("frame", N(c, "1:7")["type"]!.ToString());
        Assert.Equal("rect", c.Nodes.Single(n => n["figmaId"]?.ToString() == "I1:7;99:2")["type"]!.ToString());
        Assert.Contains(c.Warnings, w => w.Contains("other Figma files"));

        // Variables: modes (default first), aliases followed, see-through colours as rgba, true/false left out.
        var col = N(c, "VariableCollectionId:1:0");
        Assert.Equal("""[{"id":"m1:0","name":"Light"},{"id":"m1:1","name":"Dark"}]""", col["modeList"]!.ToJsonString());
        Assert.Equal("""{"m1:0":"#003366","m1:1":"rgba(255, 255, 255, 0.5)"}""", N(c, "VariableID:1:1")["values"]!.ToJsonString());
        Assert.Equal("number", N(c, "VariableID:1:3")["kind"]!.ToString());
        Assert.DoesNotContain(c.Nodes, n => n["figmaId"]?.ToString() == "VariableID:1:4");
        Assert.Contains(c.Warnings, w => w.Contains("true/false"));

        // Everything applies to a document in one go (instances after their components).
        var doc = new Document();
        doc.Nodes[Document.RootId] = new JsonObject { ["id"] = "root", ["type"] = "root" };
        doc.Apply(new JsonArray(c.Nodes.Select(n => (JsonNode)new JsonObject { ["op"] = "create", ["node"] = n.DeepClone() }).ToArray()));
        Assert.Equal(c.Nodes.Count + 1, doc.Nodes.Count);
    }

    [Fact]
    public void Updating_changes_figma_layers_and_keeps_atelier_ones()
    {
        var first = new FigmaConverter().Convert(File(), Variables());
        var doc = new Document();
        doc.Nodes[Document.RootId] = new JsonObject { ["id"] = "root", ["type"] = "root" };
        doc.Apply(new JsonArray(first.Nodes.Select(n => (JsonNode)new JsonObject { ["op"] = "create", ["node"] = n.DeepClone() }).ToArray()));
        // In Atelier: a content-field name on the title, a note layer of the team's own, one inside the About frame.
        doc.Apply(JsonNode.Parse("""
            [ {"op":"set","id":"fg-1:3","props":{"cmsName":"Heading","name":"Title"}},
              {"op":"create","node":{"id":"own1","type":"text","parent":"fg-1:2","key":"z","text":"Note"}},
              {"op":"create","node":{"id":"own2","type":"rect","parent":"fg-1:9","key":"a"}} ]
            """)!.AsArray());

        var next = new FigmaConverter().Convert(File(title: "Hello again", about: false), Variables());
        var plan = FigmaSync.Plan(doc, next.Nodes);
        doc.Apply(plan.Ops);
        Assert.Equal("Hello again", doc.Get("fg-1:3")!["text"]!.ToString());
        Assert.Equal("Heading", doc.Get("fg-1:3")!["cmsName"]!.ToString());   // Atelier's own mark stays
        Assert.NotNull(doc.Get("own1"));
        Assert.Null(doc.Get("fg-1:9"));
        Assert.Null(doc.Get("own2"));
        Assert.Equal((0, 1, 1), (plan.Created, plan.Deleted, plan.OwnRemoved));
        Assert.True(plan.Updated >= 1);
        Assert.Null(doc.Get("fg-1:6")!["onClick"]);   // its target is gone

        // Nothing changed in Figma: nothing to do.
        Assert.Empty(FigmaSync.Plan(doc, new FigmaConverter().Convert(File(title: "Hello again", about: false), Variables()).Nodes).Ops);
    }

    private sealed class FakeFigma(JsonObject file, JsonObject? variables) : IFigmaApi
    {
        public JsonObject File { get; set; } = file;
        public int Downloads;
        public Task<JsonObject> FileAsync(string key, CancellationToken ct) => Task.FromResult((JsonObject)File.DeepClone());
        public Task<JsonObject?> VariablesAsync(string key, CancellationToken ct) => Task.FromResult(variables?.DeepClone() as JsonObject);
        public Task<Dictionary<string, string>> ImageFillsAsync(string key, CancellationToken ct) => Task.FromResult(new Dictionary<string, string> { ["ref1"] = "https://figma.test/ref1.png" });
        public Task<Dictionary<string, string?>> RenderAsync(string key, IReadOnlyList<string> ids, CancellationToken ct) =>
            Task.FromResult(ids.ToDictionary(i => i, i => (string?)$"https://figma.test/render/{i}.png"));
        public Task<byte[]> DownloadAsync(string url, long maxBytes, CancellationToken ct) { Downloads++; return Task.FromResult(Png); }
    }
    private sealed class Factory(IFigmaApi api) : IFigmaApiFactory { public IFigmaApi Create(string token) => api; }

    /// <summary>A 1×1 PNG.</summary>
    private static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");

    [Fact]
    public async Task Imports_into_a_new_file_and_updates_it_from_figma()
    {
        var folder = Path.Combine(Path.GetTempPath(), "atelier-figma-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        try
        {
            var user = new User { UserName = "dee", FullName = "Dee", Role = Roles.Designer };
            var viewer = new User { UserName = "vic", FullName = "Vic", Role = Roles.Viewer };
            await store.SaveUserAsync(user);
            var fake = new FakeFigma(File(), Variables());
            var rooms = new RoomManager(store, NullLogger<RoomManager>.Instance);
            var svc = new FigmaImportService(store, rooms, new Factory(fake), new ConfigurationBuilder().Build(), NullLogger<FigmaImportService>.Instance);

            await Assert.ThrowsAsync<ApiException>(() => svc.ImportAsync(viewer, "https://www.figma.com/design/AbCdEf123456/x", "t", null));
            await Assert.ThrowsAsync<ApiException>(() => svc.ImportAsync(user, "https://example.com/x", "t", null));
            var r = await svc.ImportAsync(user, "https://www.figma.com/design/AbCdEf123456/x", "figd_token", null);
            Assert.Equal("Acme website", r.File.Name);
            Assert.Equal(3, r.Variables);
            Assert.Equal(2, r.Images);   // the image fill, and the rendered layers (identical pictures are stored once)
            var doc = Document.FromJson(await rooms.ReadJsonAsync(r.File.Id));
            Assert.Equal("AbCdEf123456", doc.Get("root")!["figma"]!["fileKey"]!.ToString());
            Assert.NotNull(doc.Get("fg-1:4")!["assetId"]);
            Assert.NotNull(doc.Get("fg-1:5")!["assetId"]);
            // Nothing is approved by importing.
            var approved = Document.FromJson((await store.GetApprovedAsync(r.File.Id))!.Json);
            Assert.Null(approved.Get("fg-1:2"));
            Assert.DoesNotContain("figd_token", System.IO.File.ReadAllText(Path.Combine(folder, "files.json")));

            // Update: the title changed in Figma; the image fill isn't fetched again.
            fake.File = File(title: "Hello again");
            var before = fake.Downloads;
            var u = await svc.UpdateAsync(user, r.File.Id, "figd_token");
            Assert.True(u.Updated >= 1);
            Assert.Equal(0, u.Created);
            Assert.Equal(before + 2, fake.Downloads);   // only the two rendered layers
            doc = Document.FromJson(await rooms.ReadJsonAsync(r.File.Id));
            Assert.Equal("Hello again", doc.Get("fg-1:3")!["text"]!.ToString());
        }
        finally { Directory.Delete(folder, true); }
    }
}
