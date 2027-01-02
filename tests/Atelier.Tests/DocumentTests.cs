using System.Text.Json.Nodes;
using Atelier.Core;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Atelier.Tests;

public class DocumentTests
{
    private static JsonArray Ops(params object[] ops) => (JsonArray)JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(ops))!;
    private static object Create(string id, string type, string parent, string key, object? extra = null)
    {
        var node = new Dictionary<string, object?> { ["id"] = id, ["type"] = type, ["parent"] = parent, ["key"] = key };
        if (extra != null) foreach (var p in extra.GetType().GetProperties()) node[p.Name] = p.GetValue(extra);
        return new { op = "create", node };
    }

    [Fact]
    public void Fractional_keys_sort_between_their_neighbours()
    {
        var keys = new List<string> { FractionalIndex.Between(null, null) };
        var rnd = new Random(7);
        for (var i = 0; i < 500; i++)
        {
            keys.Sort(string.CompareOrdinal);
            var at = rnd.Next(keys.Count + 1);
            var k = FractionalIndex.Between(at == 0 ? null : keys[at - 1], at == keys.Count ? null : keys[at]);
            if (at > 0) Assert.True(string.CompareOrdinal(keys[at - 1], k) < 0);
            if (at < keys.Count) Assert.True(string.CompareOrdinal(k, keys[at]) < 0);
            Assert.False(k.EndsWith('0'));
            keys.Add(k);
        }
        Assert.Equal(501, keys.Distinct().Count());
        Assert.Throws<ArgumentException>(() => FractionalIndex.Between("b", "a"));
    }

    [Fact]
    public void Batches_apply_all_or_nothing()
    {
        var d = Document.CreateNew("Test");
        d.Apply(Ops(Create("f1", "frame", "page-1", "V", new { x = 0, y = 0, w = 100, h = 100 }), Create("r1", "rect", "f1", "V")));
        Assert.Equal(1, d.Version);
        Assert.Equal(["r1"], d.ChildrenOf("f1").Select(n => n["id"]!.GetValue<string>()));

        // The second op is invalid (a rect can't hold layers), so the first one is undone too.
        var bad = Ops(new { op = "set", id = "f1", props = new { name = "Renamed" } }, Create("x", "rect", "r1", "V"));
        Assert.Throws<DocumentException>(() => d.Apply(bad));
        Assert.Null(d.Get("f1")!["name"]);
        Assert.Null(d.Get("x"));
        Assert.Equal(1, d.Version);
    }

    [Fact]
    public void Structure_rules_are_enforced()
    {
        var d = Document.CreateNew("Test");
        d.Apply(Ops(Create("f1", "frame", "page-1", "V"), Create("f2", "frame", "f1", "V"), Create("c1", "component", "page-1", "k")));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "move", id = "f1", parent = "f2", key = "V" })));     // into itself
        Assert.Throws<DocumentException>(() => d.Apply(Ops(Create("p", "page", "f1", "V"))));                               // pages go in the root
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "f1", props = new { parent = "f2" } })));  // structure isn't a property
        Assert.Throws<DocumentException>(() => d.Apply(Ops(Create("i1", "instance", "c1", "V", new { componentId = "c1" })))); // inside its own component
        Assert.Throws<DocumentException>(() => d.Apply(Ops(Create("i2", "instance", "page-1", "z", new { componentId = "f1" })))); // not a component
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "delete", id = "page-1" })));                          // the last page
        Assert.Throws<DocumentException>(() => d.Apply(Ops(Create("bad id!", "rect", "page-1", "z"))));
        d.Apply(Ops(Create("i3", "instance", "f2", "V", new { componentId = "c1" })));
        // Moving the frame that holds an instance into the instance's component would put the component inside itself.
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "move", id = "f1", parent = "c1", key = "V" })));

        d.Apply(Ops(new { op = "delete", id = "f1" }, new { op = "delete", id = "f1" }));   // a second delete of the same node is a no-op
        Assert.Null(d.Get("f2"));
        Assert.Null(d.Get("i3"));
    }

    [Fact]
    public void Vectors_take_path_data_and_nothing_else()
    {
        var d = Document.CreateNew("Test");
        d.Apply(Ops(Create("v1", "vector", "page-1", "V", new { x = 0, y = 0, w = 24, h = 24, vw = 24, vh = 24, path = "M2 12 L9 19 L22 4 Z" })));
        d.Apply(Ops(new { op = "set", id = "v1", props = new { path = "M0 0 C1.5e1 0 24 9 24 24z" } }));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "v1", props = new { path = "M0 0 url(#x)" } })));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "v1", props = new { path = 5 } })));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(Create("v2", "vector", "page-1", "k", new { path = "<script>" }))));
        d.Apply(Ops(Create("f1", "frame", "page-1", "X"), Create("v3", "vector", "f1", "V", new { path = "M0 0 L1 1" })));
    }

    [Fact]
    public void Text_runs_and_prototype_links_are_checked()
    {
        var d = Document.CreateNew("Test");
        d.Apply(Ops(Create("t1", "text", "page-1", "V", new { text = "Hello world", runs = new object[] { new { start = 0, end = 5, fontWeight = 700, color = "#ff000080", href = "/about" } } })));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { runs = new object[] { new { start = 0, end = 5, href = "javascript:alert(1)" } } } })));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { runs = new object[] { new { start = 0, end = 5, color = "red" } } } })));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { runs = new object[] { new { start = 3, end = 1 } } } })));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { runs = new object[] { new { start = 0, end = 1, style = "x" } } } })));
        d.Apply(Ops(new { op = "set", id = "t1", props = new { onClick = new { to = "", action = "url", url = "https://example.com", transition = "instant" } } }));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { onClick = new { to = "", action = "url", url = "javascript:alert(1)" } } })));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { onClick = new { to = "x", action = "overlay", backdrop = "black" } } })));
        // Motion: names and numbers in range only (it's published as a data-motion attribute).
        d.Apply(Ops(new { op = "set", id = "t1", props = new { motion = new { appear = new { on = "view", opacity = 0, y = 24, duration = 500, ease = "spring" }, hover = new { scale = 1.05 }, press = new { scale = 0.97 } } } }));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { motion = new { appear = new { on = "view", opacity = 3 } } } })));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { motion = new { appear = new { opacity = 0 } } } })));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { motion = new { hover = new { blur = 2 } } } })));
        d.Apply(Ops(new { op = "set", id = "t1", props = new { motion = new { scroll = new { from = new { y = 80 }, to = new { y = -80, scale = 1.1 } }, stagger = 120, hover = new { scale = 1.05, ease = "spring" } } } }));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { motion = new { scroll = new { from = new { delay = 80 } } } } })));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { motion = new { stagger = 9000 } } })));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { motion = new { press = new { ease = "linear" } } } })));
        Assert.Throws<DocumentException>(() => d.Apply(Ops(new { op = "set", id = "t1", props = new { motion = new { appear = new { on = "view", ease = "x\" onload=\"y" } } } })));
        // An empty setting sent as null (no delay) is left out, not refused: refusing it put the old effect back.
        d.Apply((JsonArray)JsonNode.Parse("""[{"op":"set","id":"t1","props":{"motion":{"appear":{"on":"view","opacity":0,"scale":0.9,"duration":500,"delay":null,"ease":"out"},"hover":null}}}]""")!);
        var ap = d.Get("t1")!["motion"]!["appear"]!.AsObject();
        Assert.False(ap.ContainsKey("delay"));
        Assert.Equal(0.9, ap["scale"]!.GetValue<double>());
        Assert.False(d.Get("t1")!["motion"]!.AsObject().ContainsKey("hover"));
    }

    [Fact]
    public void Properties_set_and_clear()
    {
        var d = Document.CreateNew("Test");
        d.Apply(Ops(Create("t1", "text", "page-1", "V", new { text = "Hi", fontSize = 16 })));
        d.Apply((JsonArray)JsonNode.Parse("""[{"op":"set","id":"t1","props":{"text":"Hello","fontSize":null,"fills":[{"type":"solid","color":"#ff0000"}]}}]""")!);
        var t = d.Get("t1")!;
        Assert.Equal("Hello", t["text"]!.GetValue<string>());
        Assert.False(t.ContainsKey("fontSize"));
        Assert.Equal("#ff0000", t["fills"]![0]!["color"]!.GetValue<string>());
        var copy = Document.FromJson(d.ToJson());
        Assert.Equal(d.Version, copy.Version);
        Assert.Equal(d.Nodes.Count, copy.Nodes.Count);
    }
}

public class RoomTests
{
    private sealed class Fake(User user, bool canEdit = true) : IRoomConnection
    {
        public string ConnectionId { get; } = Guid.NewGuid().ToString("N")[..8];
        public User User { get; } = user;
        public bool CanEdit { get; } = canEdit;
        public List<JsonObject> Received { get; } = [];
        public void Send(string json) { lock (Received) Received.Add((JsonObject)JsonNode.Parse(json)!); }
        public JsonObject Last(string t) { lock (Received) return Received.Last(m => m["t"]!.GetValue<string>() == t); }
    }

    private static async Task<(FileStore Store, Guid File, string Folder)> NewFileAsync()
    {
        var folder = Path.Combine(Path.GetTempPath(), "atelier-tests-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        var f = new DesignFile { Name = "Test" };
        await store.SaveFileAsync(f);
        return (store, f.Id, folder);
    }

    [Fact]
    public async Task Edits_reach_others_in_order_and_survive_a_restart()
    {
        var (store, id, folder) = await NewFileAsync();
        try
        {
            var room = await Room.LoadAsync(id, store, NullLogger.Instance);
            var ann = new Fake(new User { UserName = "ann" });
            var bob = new Fake(new User { UserName = "bob" });
            var viewer = new Fake(new User { UserName = "vic", Role = Roles.Viewer }, canEdit: false);
            await room.JoinAsync(ann);
            await room.JoinAsync(bob);
            await room.JoinAsync(viewer);
            Assert.Equal(2, viewer.Last("init")["peers"]!.AsArray().Count);
            Assert.Equal("join", ann.Received.Last()["t"]!.GetValue<string>());

            var create = (JsonArray)JsonNode.Parse("""[{"op":"create","node":{"id":"r1","type":"rect","parent":"page-1","key":"V","x":10}}]""")!;
            await room.SubmitAsync(ann, "b1", create);
            Assert.Equal(1, ann.Last("ack")["v"]!.GetValue<long>());
            Assert.Equal("r1", bob.Last("ops")["ops"]![0]!["node"]!["id"]!.GetValue<string>());

            // Both set x: the later one (in the room's order) wins for everyone.
            await room.SubmitAsync(bob, "b2", (JsonArray)JsonNode.Parse("""[{"op":"set","id":"r1","props":{"x":50}}]""")!);
            await room.SubmitAsync(ann, "b3", (JsonArray)JsonNode.Parse("""[{"op":"set","id":"r1","props":{"x":70}}]""")!);
            Assert.Equal(70, room.Document.Get("r1")!["x"]!.GetValue<int>());
            Assert.Equal(3, bob.Last("ops")["v"]!.GetValue<long>());

            await room.SubmitAsync(viewer, "b4", (JsonArray)JsonNode.Parse("""[{"op":"set","id":"r1","props":{"x":1}}]""")!);
            Assert.Equal("b4", viewer.Last("reject")["batch"]!.GetValue<string>());
            await room.SubmitAsync(bob, "b5", (JsonArray)JsonNode.Parse("""[{"op":"set","id":"nope","props":{"x":1}}]""")!);
            Assert.Contains("no node", bob.Last("reject")["reason"]!.GetValue<string>());

            room.Presence(ann, new JsonObject { ["cursor"] = new JsonObject { ["x"] = 5, ["y"] = 6 } });
            Assert.Equal(ann.ConnectionId, bob.Last("presence")["from"]!.GetValue<string>());

            // Not everyone has left, so nothing was snapshotted: a fresh load replays the log.
            var again = await Room.LoadAsync(id, store, NullLogger.Instance);
            Assert.Equal(3, again.Document.Version);
            Assert.Equal(70, again.Document.Get("r1")!["x"]!.GetValue<int>());

            await room.LeaveAsync(ann);
            await room.LeaveAsync(bob);
            Assert.True(await room.LeaveAsync(viewer));
            Assert.Empty(await store.GetOpsAsync(id, 0));                 // saved as a snapshot; the log is cleared
            Assert.Equal(3, (await store.GetSnapshotAsync(id))!.Value.Version);
        }
        finally { Directory.Delete(folder, true); }
    }

    [Fact]
    public void Passwords_hash_and_verify()
    {
        var h = Passwords.Hash("correct horse battery");
        Assert.True(Passwords.Verify("correct horse battery", h));
        Assert.False(Passwords.Verify("wrong", h));
        Assert.Throws<ArgumentException>(() => Passwords.CheckStrength("short"));
    }
}
