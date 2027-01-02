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
    public void Mixed_text_styles_masks_and_overlays_come_across()
    {
        var black = """{ "type": "SOLID", "color": { "r": 0, "g": 0, "b": 0, "a": 1 } }""";
        var file = (JsonObject)JsonNode.Parse($$"""
            { "name": "Mixed", "version": "1", "document": { "id": "0:0", "type": "DOCUMENT", "children": [
              { "id": "0:1", "type": "CANVAS", "name": "Page", "children": [
                { "id": "6:1", "type": "FRAME", "name": "Home", "absoluteBoundingBox": { "x": 0, "y": 0, "width": 400, "height": 300 }, "fills": [],
                  "children": [
                    { "id": "6:2", "type": "TEXT", "name": "Body", "characters": "Read the guide now", "absoluteBoundingBox": { "x": 0, "y": 0, "width": 200, "height": 20 },
                      "style": { "fontFamily": "Inter", "fontSize": 16, "fontWeight": 400 }, "fills": [ {{black}} ],
                      "characterStyleOverrides": [0,0,0,0,0,0,0,0,0,1,1,1,1,1,0,2,2,2],
                      "styleOverrideTable": {
                        "1": { "fontWeight": 700, "hyperlink": { "type": "URL", "url": "https://example.com/guide" } },
                        "2": { "italic": true, "textDecoration": "UNDERLINE", "fills": [ { "type": "SOLID", "color": { "r": 1, "g": 0, "b": 0, "a": 1 } } ] } } },
                    { "id": "6:3", "type": "GROUP", "name": "Avatar", "absoluteBoundingBox": { "x": 0, "y": 100, "width": 80, "height": 80 },
                      "children": [
                        { "id": "6:4", "type": "ELLIPSE", "name": "Circle", "isMask": true, "maskType": "ALPHA", "absoluteBoundingBox": { "x": 0, "y": 100, "width": 80, "height": 80 }, "fills": [ {{black}} ] },
                        { "id": "6:5", "type": "RECTANGLE", "name": "Photo", "absoluteBoundingBox": { "x": 0, "y": 100, "width": 80, "height": 80 }, "fills": [ {{black}} ] } ] },
                    { "id": "6:6", "type": "RECTANGLE", "name": "Menu button", "absoluteBoundingBox": { "x": 300, "y": 0, "width": 40, "height": 40 }, "fills": [ {{black}} ],
                      "interactions": [ { "trigger": { "type": "ON_CLICK" }, "actions": [ { "type": "NODE", "destinationId": "6:9", "navigation": "OVERLAY", "transition": { "type": "MOVE_IN", "direction": "TOP", "duration": 0.2 } } ] } ] },
                    { "id": "6:7", "type": "RECTANGLE", "name": "Next", "absoluteBoundingBox": { "x": 300, "y": 100, "width": 40, "height": 40 }, "fills": [ {{black}} ],
                      "interactions": [ { "trigger": { "type": "ON_CLICK" }, "actions": [ { "type": "NODE", "destinationId": "6:10", "navigation": "NAVIGATE", "transition": { "type": "SMART_ANIMATE", "duration": 0.4 } } ] } ] },
                    { "id": "6:8", "type": "RECTANGLE", "name": "Docs", "absoluteBoundingBox": { "x": 300, "y": 200, "width": 40, "height": 40 }, "fills": [ {{black}} ],
                      "interactions": [ { "trigger": { "type": "ON_CLICK" }, "actions": [ { "type": "URL", "url": "https://example.com/docs" } ] } ] } ] },
                { "id": "6:9", "type": "FRAME", "name": "Menu", "absoluteBoundingBox": { "x": 500, "y": 0, "width": 200, "height": 300 }, "fills": [],
                  "overlayPositionType": "TOP_RIGHT", "overlayBackgroundInteraction": "CLOSE_ON_CLICK_OUTSIDE",
                  "overlayBackground": { "type": "SOLID_COLOR", "color": { "r": 0, "g": 0, "b": 0, "a": 0.4 } },
                  "children": [ { "id": "6:11", "type": "RECTANGLE", "name": "Close", "absoluteBoundingBox": { "x": 660, "y": 0, "width": 40, "height": 40 }, "fills": [ {{black}} ],
                    "interactions": [ { "trigger": { "type": "ON_CLICK" }, "actions": [ { "type": "CLOSE" } ] } ] } ] },
                { "id": "6:10", "type": "FRAME", "name": "Second", "absoluteBoundingBox": { "x": 800, "y": 0, "width": 400, "height": 300 }, "fills": [] }
              ] } ] } }
            """)!;
        var c = new FigmaConverter().Convert(file, null);

        // Part bold with a link, part italic, underlined and red: runs over the characters.
        var runs = N(c, "6:2")["runs"]!.AsArray();
        Assert.Equal(2, runs.Count);
        Assert.Equal((9, 14, 700, "https://example.com/guide"), (runs[0]!["start"]!.GetValue<int>(), runs[0]!["end"]!.GetValue<int>(), runs[0]!["fontWeight"]!.GetValue<int>(), runs[0]!["href"]!.ToString()));
        Assert.Equal((15, 18, true, true, "#ff0000"), (runs[1]!["start"]!.GetValue<int>(), runs[1]!["end"]!.GetValue<int>(), runs[1]!["italic"]!.GetValue<bool>(), runs[1]!["underline"]!.GetValue<bool>(), runs[1]!["color"]!.ToString()));
        Assert.DoesNotContain(c.Warnings, w => w.Contains("mixed", StringComparison.OrdinalIgnoreCase));

        // An outline mask stays a shape: the group is editable, not a picture.
        Assert.NotEqual("image", N(c, "6:3")["type"]!.ToString());
        Assert.True(N(c, "6:4")["mask"]!.GetValue<bool>());
        Assert.Equal("rect", N(c, "6:5")["type"]!.ToString());

        // An overlay opened from the top, placed and closed as its frame says; close, smart animate and a web address.
        var menu = N(c, "6:6")["onClick"]!;
        Assert.Equal(("overlay", "slide-up", 200, "top", true, "#00000066"), (menu["action"]!.ToString(), menu["transition"]!.ToString(), menu["duration"]!.GetValue<int>(), menu["position"]!.ToString(), menu["closeOutside"]!.GetValue<bool>(), menu["backdrop"]!.ToString()));
        Assert.Equal(FigmaConverter.Id("6:9"), menu["to"]!.ToString());
        Assert.Equal("close", N(c, "6:11")["onClick"]!["action"]!.ToString());
        Assert.Equal("smart", N(c, "6:7")["onClick"]!["transition"]!.ToString());
        Assert.Equal(("url", "https://example.com/docs"), (N(c, "6:8")["onClick"]!["action"]!.ToString(), N(c, "6:8")["onClick"]!["url"]!.ToString()));

        // All of it is a valid document.
        var d = Document.CreateNew("T");
        var ops = new JsonArray();
        foreach (var n in c.Nodes.Where(n => n["type"]!.ToString() != "page" && n["parent"]!.ToString() != "root"))
        {
            var node = (JsonObject)n.DeepClone();
            if (c.Nodes.First(p => p["id"]!.ToString() == node["parent"]!.ToString())["type"]!.ToString() == "page") node["parent"] = "page-1";
            ops.Add(new JsonObject { ["op"] = "create", ["node"] = node });
        }
        d.Apply(ops);
    }

    [Fact]
    public void Vector_layers_become_editable_vectors_from_their_outlines()
    {
        var black = """{ "type": "SOLID", "color": { "r": 0, "g": 0, "b": 0, "a": 1 } }""";
        var blue = """{ "type": "SOLID", "color": { "r": 0, "g": 0.2, "b": 0.4, "a": 1 } }""";
        var circle = "M10 0 C15.52 0 20 4.48 20 10 C20 15.52 15.52 20 10 20 C4.48 20 0 15.52 0 10 C0 4.48 4.48 0 10 0 Z";
        var file = (JsonObject)JsonNode.Parse($$"""
            { "name": "Icons", "version": "1", "document": { "id": "0:0", "type": "DOCUMENT", "children": [
              { "id": "0:1", "type": "CANVAS", "name": "Page", "children": [
                { "id": "4:1", "type": "VECTOR", "name": "Check", "absoluteBoundingBox": { "x": 100, "y": 50, "width": 24, "height": 24 },
                  "fills": [ {{black}} ], "strokes": [ {{blue}} ], "strokeWeight": 2, "strokeAlign": "CENTER", "strokeCap": "ROUND", "strokeJoin": "ROUND",
                  "fillGeometry": [ { "path": "M2 12L9 19L22 4L22 20Z", "windingRule": "NONZERO" } ] },
                { "id": "4:2", "type": "LINE", "name": "Rule", "absoluteBoundingBox": { "x": 0, "y": 300, "width": 100, "height": 0 },
                  "fills": [], "strokes": [ {{blue}} ], "strokeWeight": 2, "strokeGeometry": [ { "path": "M0 -1L100 -1L100 1L0 1Z", "windingRule": "NONZERO" } ] },
                { "id": "4:3", "type": "BOOLEAN_OPERATION", "name": "Ring", "absoluteBoundingBox": { "x": 200, "y": 0, "width": 20, "height": 20 }, "cornerRadius": 4,
                  "fills": [ {{black}} ], "fillGeometry": [ { "path": "{{circle}}", "windingRule": "EVENODD" } ],
                  "children": [ { "id": "4:31", "type": "ELLIPSE", "name": "Inner", "absoluteBoundingBox": { "x": 205, "y": 5, "width": 10, "height": 10 }, "fills": [ {{black}} ] } ] },
                { "id": "4:4", "type": "VECTOR", "name": "Fancy", "absoluteBoundingBox": { "x": 300, "y": 0, "width": 20, "height": 20 },
                  "fills": [ { "type": "GRADIENT_LINEAR", "gradientStops": [] } ], "fillGeometry": [ { "path": "{{circle}}", "windingRule": "NONZERO" } ] },
                { "id": "4:5", "type": "VECTOR", "name": "Turned", "rotation": 0.3, "absoluteBoundingBox": { "x": 400, "y": 0, "width": 20, "height": 20 },
                  "fills": [ {{black}} ], "fillGeometry": [ { "path": "{{circle}}", "windingRule": "NONZERO" } ] },
                { "id": "4:6", "type": "VECTOR", "name": "Bar turned", "rotation": 1.5708, "absoluteBoundingBox": { "x": 100, "y": 200, "width": 10, "height": 20 },
                  "relativeTransform": [[0, -1, 110], [1, 0, 200]], "size": { "x": 20, "y": 10 },
                  "fills": [ {{black}} ], "strokes": [ {{blue}} ], "strokeWeight": 1, "fillGeometry": [ { "path": "M0 0L20 0L20 10L0 10Z", "windingRule": "NONZERO" } ] },
                { "id": "4:7", "type": "RECTANGLE", "name": "Tilted card", "rotation": 0.7854, "absoluteBoundingBox": { "x": 300, "y": 300, "width": 14.142, "height": 14.142 },
                  "relativeTransform": [[0.70711, -0.70711, 300], [0.70711, 0.70711, 307.071]], "size": { "x": 10, "y": 10 },
                  "fills": [ {{blue}} ], "fillGeometry": [ { "path": "M0 0L10 0L10 10L0 10Z", "windingRule": "NONZERO" } ] },
                { "id": "4:8", "type": "VECTOR", "name": "Skewed", "rotation": 0.2, "absoluteBoundingBox": { "x": 500, "y": 0, "width": 30, "height": 10 },
                  "relativeTransform": [[1, 1, 500], [0, 1, 0]], "size": { "x": 20, "y": 10 },
                  "fills": [ {{black}} ], "fillGeometry": [ { "path": "M0 0L20 0L20 10L0 10Z", "windingRule": "NONZERO" } ] },
                { "id": "5:1", "type": "COMPONENT", "name": "Icon button", "absoluteBoundingBox": { "x": 0, "y": 400, "width": 40, "height": 40 }, "fills": [],
                  "children": [ { "id": "5:2", "type": "VECTOR", "name": "Icon", "absoluteBoundingBox": { "x": 10, "y": 410, "width": 20, "height": 20 },
                                  "fills": [ {{black}} ], "fillGeometry": [ { "path": "{{circle}}", "windingRule": "NONZERO" } ] } ] },
                { "id": "5:3", "type": "INSTANCE", "name": "Red icon button", "componentId": "5:1", "absoluteBoundingBox": { "x": 100, "y": 400, "width": 40, "height": 40 },
                  "children": [ { "id": "I5:3;5:2", "type": "VECTOR", "name": "Icon", "absoluteBoundingBox": { "x": 110, "y": 410, "width": 20, "height": 20 },
                                  "fills": [ { "type": "SOLID", "color": { "r": 1, "g": 0, "b": 0, "a": 1 } } ], "fillGeometry": [ { "path": "{{circle}}", "windingRule": "NONZERO" } ] } ] }
              ] } ] } }
            """)!;
        var c = new FigmaConverter().Convert(file, null);

        var check = N(c, "4:1");
        Assert.Equal(("vector", 102.0, 54.0, 20.0, 16.0), (check["type"]!.ToString(), check["x"]!.GetValue<double>(), check["y"]!.GetValue<double>(), check["w"]!.GetValue<double>(), check["h"]!.GetValue<double>()));
        Assert.Equal("M0 8 L7 15 L20 0 L20 16 Z", check["path"]!.ToString());
        Assert.Equal(("#000000", "#003366", 2.0, "round", "round"), (check["fill"]!["color"]!.ToString(), check["stroke"]!["color"]!.ToString(), check["stroke"]!["width"]!.GetValue<double>(), check["strokeCap"]!.ToString(), check["strokeJoin"]!.ToString()));

        // A stroke-only line is drawn from its stroke's outline, filled with the stroke colour.
        var rule = N(c, "4:2");
        Assert.Equal(("vector", 299.0, 100.0, 2.0, "#003366"), (rule["type"]!.ToString(), rule["y"]!.GetValue<double>(), rule["w"]!.GetValue<double>(), rule["h"]!.GetValue<double>(), rule["fill"]!["color"]!.ToString()));
        Assert.Null(rule["stroke"]);

        // A boolean group is its result: one even-odd vector, measured on the curve, no radius, its parts left out.
        var ring = N(c, "4:3");
        Assert.Equal(("vector", "evenodd", 20.0, 20.0), (ring["type"]!.ToString(), ring["fillRule"]!.ToString(), ring["w"]!.GetValue<double>(), ring["h"]!.GetValue<double>()));
        Assert.Null(ring["radius"]);
        Assert.DoesNotContain(c.Nodes, n => n["id"]!.ToString() == FigmaConverter.Id("4:31"));

        // A rotated vector: its outline turned by its own transform, placed by its bounding box (a 20×10 bar turned 90°).
        var bar = N(c, "4:6");
        Assert.Equal(("vector", 100.0, 200.0, 10.0, 20.0), (bar["type"]!.ToString(), bar["x"]!.GetValue<double>(), bar["y"]!.GetValue<double>(), bar["w"]!.GetValue<double>(), bar["h"]!.GetValue<double>()));
        Assert.Equal("M10 0 L10 20 L0 20 L0 0 Z", bar["path"]!.ToString());
        Assert.Equal(1.0, bar["stroke"]!["width"]!.GetValue<double>());
        // A rotated rectangle with a plain fill: a diamond.
        var tilted = N(c, "4:7");
        Assert.Equal("vector", tilted["type"]!.ToString());
        Assert.True(Math.Abs(tilted["w"]!.GetValue<double>() - 14.14) < 0.02);
        Assert.StartsWith("M7.071 0 L14.142 7.071", tilted["path"]!.ToString());
        // A skewed one can't be a plain turn: still a picture.
        Assert.Equal("image", N(c, "4:8")["type"]!.ToString());

        // What a vector can't show exactly stays a picture.
        Assert.Equal("image", N(c, "4:4")["type"]!.ToString());
        Assert.Equal("image", N(c, "4:5")["type"]!.ToString());
        Assert.Equal(3, c.Renders.Count);

        // A recoloured icon in an instance is an override on the component's vector.
        Assert.Equal("vector", N(c, "5:2")["type"]!.ToString());
        Assert.Equal("#ff0000", N(c, "5:3")["overrides"]![FigmaConverter.Id("5:2")]!["fill"]!["color"]!.ToString());

        // Every vector is accepted by the document.
        var doc = Document.CreateNew("Icons");
        var page = c.Nodes.First(n => n["type"]!.ToString() == "page");
        Assert.NotNull(page);
        var ops = new JsonArray(c.Nodes.Select(n => (JsonNode)new JsonObject { ["op"] = "create", ["node"] = n.DeepClone() }).ToArray());
        doc.Apply(ops);
        Assert.Equal("vector", doc.Get(FigmaConverter.Id("4:1"))!["type"]!.ToString());
    }

    [Fact]
    public void Gradients_effects_and_blend_modes_come_across_as_editable_layers()
    {
        var file = (JsonObject)JsonNode.Parse("""
            { "name": "Fx", "version": "1", "document": { "id": "0:0", "type": "DOCUMENT", "children": [
              { "id": "0:1", "type": "CANVAS", "name": "Page", "children": [
                { "id": "3:1", "type": "RECTANGLE", "name": "Card", "absoluteBoundingBox": { "x": 0, "y": 0, "width": 200, "height": 100 }, "blendMode": "MULTIPLY",
                  "fills": [ { "type": "GRADIENT_LINEAR", "gradientHandlePositions": [ { "x": 0, "y": 0.5 }, { "x": 1, "y": 0.5 }, { "x": 0, "y": 1 } ],
                               "gradientStops": [ { "position": 0, "color": { "r": 1, "g": 0, "b": 0, "a": 1 } }, { "position": 1, "color": { "r": 0, "g": 0, "b": 1, "a": 0.5 } } ] } ],
                  "effects": [ { "type": "DROP_SHADOW", "offset": { "x": 0, "y": 4 }, "radius": 12, "spread": 2, "color": { "r": 0, "g": 0, "b": 0, "a": 0.25 }, "visible": true },
                               { "type": "INNER_SHADOW", "offset": { "x": 1, "y": 1 }, "radius": 3, "color": { "r": 1, "g": 1, "b": 1, "a": 1 } },
                               { "type": "BACKGROUND_BLUR", "radius": 20 } ] },
                { "id": "3:2", "type": "ELLIPSE", "name": "Glow", "absoluteBoundingBox": { "x": 0, "y": 200, "width": 80, "height": 80 }, "blendMode": "LINEAR_BURN",
                  "fills": [ { "type": "GRADIENT_RADIAL", "gradientStops": [ { "position": 0, "color": { "r": 1, "g": 1, "b": 1, "a": 1 } }, { "position": 1, "color": { "r": 1, "g": 1, "b": 1, "a": 0 } } ] } ],
                  "effects": [ { "type": "LAYER_BLUR", "radius": 8 } ] }
              ] } ] } }
            """)!;
        var c = new FigmaConverter().Convert(file, null);
        var card = N(c, "3:1");
        Assert.Equal("rect", card["type"]!.ToString());
        var g = card["fill"]!["gradient"]!;
        Assert.Equal(("linear", 90.0, "#ff0000", "#0000ff80"), (g["type"]!.ToString(), g["angle"]!.GetValue<double>(), g["stops"]![0]!["color"]!.ToString(), g["stops"]![1]!["color"]!.ToString()));
        Assert.Equal("#ff0000", card["fill"]!["color"]!.ToString());
        var fx = card["effects"]!.AsArray();
        Assert.Equal(("drop", 12.0, 2.0, "#00000040"), (fx[0]!["type"]!.ToString(), fx[0]!["blur"]!.GetValue<double>(), fx[0]!["spread"]!.GetValue<double>(), fx[0]!["color"]!.ToString()));
        Assert.Equal(("inner", "bg-blur", 10.0), (fx[1]!["type"]!.ToString(), fx[2]!["type"]!.ToString(), fx[2]!["radius"]!.GetValue<double>()));
        Assert.Equal("multiply", card["blend"]!.ToString());

        var glow = N(c, "3:2");
        Assert.Equal(("ellipse", "radial", "layer-blur", 4.0), (glow["type"]!.ToString(), glow["fill"]!["gradient"]!["type"]!.ToString(), glow["effects"]![0]!["type"]!.ToString(), glow["effects"]![0]!["radius"]!.GetValue<double>()));
        Assert.Null(glow["blend"]);
        Assert.Contains(c.Warnings, w => w.Contains("Linear burn"));
    }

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

    /// <summary>What the "Atelier: export variables" plugin saves: the REST shape plus where it came from.</summary>
    private static JsonObject PluginFile(string? fileKey = null)
    {
        var v = Variables();
        v["format"] = FigmaImportService.VariablesFormat;
        v["version"] = 1;
        v["fileName"] = "Acme website";
        v["fileKey"] = fileKey;
        return v;
    }

    [Fact]
    public async Task Variables_come_from_a_plugin_file_without_enterprise_and_stay_through_updates_without_one()
    {
        var folder = Path.Combine(Path.GetTempPath(), "atelier-figma-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        try
        {
            var user = new User { UserName = "dee", FullName = "Dee", Role = Roles.Designer };
            await store.SaveUserAsync(user);
            var fake = new FakeFigma(File(), variables: null);   // not an Enterprise seat: Figma shares no variables
            var rooms = new RoomManager(store, NullLogger<RoomManager>.Instance);
            var svc = new FigmaImportService(store, rooms, new Factory(fake), new ConfigurationBuilder().Build(), NullLogger<FigmaImportService>.Instance);
            const string link = "https://www.figma.com/design/AbCdEf123456/x";

            // Without a file: no variables, and the warning says how to get them.
            var plain = await svc.ImportAsync(user, link, "t", null);
            Assert.Equal(0, plain.Variables);
            Assert.Contains(plain.Warnings, w => w.Contains("Atelier plugin"));

            // Not a variables file, or one from another Figma file: refused before anything is made.
            await Assert.ThrowsAsync<ApiException>(() => svc.ImportAsync(user, link, "t", null, default, new JsonObject { ["format"] = "something-else", ["meta"] = new JsonObject() }));
            await Assert.ThrowsAsync<ApiException>(() => svc.ImportAsync(user, link, "t", null, default, new JsonObject { ["format"] = FigmaImportService.VariablesFormat }));
            await Assert.ThrowsAsync<ApiException>(() => svc.ImportAsync(user, link, "t", null, default, PluginFile(fileKey: "OtherFile999")));

            var r = await svc.ImportAsync(user, link, "t", null, default, PluginFile(fileKey: "AbCdEf123456"));
            Assert.Equal(3, r.Variables);
            Assert.DoesNotContain(r.Warnings, w => w.Contains("Enterprise"));
            var doc = Document.FromJson(await rooms.ReadJsonAsync(r.File.Id));
            Assert.Equal(FigmaConverter.Id("VariableID:1:1"), doc.Get("fg-1:3")!["vars"]!["fill"]!.ToString());
            Assert.NotNull(doc.Get("fg-1:2")!["modes"]);

            // An update without a variables file keeps them (and the layers' links to them) as they are.
            fake.File = File(title: "Hello again");
            var u = await svc.UpdateAsync(user, r.File.Id, "t");
            Assert.Contains(u.Warnings, w => w.Contains("kept as they are"));
            doc = Document.FromJson(await rooms.ReadJsonAsync(r.File.Id));
            Assert.Equal("Hello again", doc.Get("fg-1:3")!["text"]!.ToString());
            Assert.NotNull(doc.Get(FigmaConverter.Id("VariableID:1:2")));
            Assert.Equal(FigmaConverter.Id("VariableID:1:1"), doc.Get("fg-1:3")!["vars"]!["fill"]!.ToString());
            Assert.NotNull(doc.Get("fg-1:2")!["modes"]);

            // With a new file, a changed value comes through.
            var changed = PluginFile();
            changed["meta"]!["variables"]!["VariableID:1:3"]!["valuesByMode"] = new JsonObject { ["1:0"] = 12, ["1:1"] = 12 };
            await svc.UpdateAsync(user, r.File.Id, "t", default, changed);
            doc = Document.FromJson(await rooms.ReadJsonAsync(r.File.Id));
            Assert.Contains("12", doc.Get(FigmaConverter.Id("VariableID:1:3"))!["values"]!.ToJsonString());
        }
        finally { Directory.Delete(folder, true); }
    }

    [Fact]
    public void Kept_variables_make_no_changes_when_an_update_brings_none()
    {
        var doc = new Document();
        doc.Nodes[Document.RootId] = new JsonObject { ["id"] = Document.RootId, ["type"] = NodeTypes.Root, ["name"] = "x" };
        var first = new FigmaConverter().Convert(File(), Variables());
        doc.Apply(new JsonArray(first.Nodes.Select(n => (JsonNode)new JsonObject { ["op"] = "create", ["node"] = n.DeepClone() }).ToArray()));
        var kept = doc.Nodes.Values.Where(n => n["figmaId"] != null && n["type"]?.ToString() is "collection" or "variable").ToList();
        var again = new FigmaConverter().Convert(File(), null, kept);
        Assert.Empty(FigmaSync.Plan(doc, again.Nodes).Ops);
    }
}
