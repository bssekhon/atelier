using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Atelier.Core;
using Atelier.Server;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Atelier.Tests;

public class AssistantTests
{
    private static JsonArray Ops(string json) => (JsonArray)JsonNode.Parse(json)!;

    private static Document Doc()
    {
        var d = Document.CreateNew("Site");
        d.Apply(Ops("""
            [{"op":"create","node":{"id":"col","type":"collection","parent":"root","key":"a","name":"Tokens","modeList":[{"id":"m1","name":"Default"}]}},
             {"op":"create","node":{"id":"v-brand","type":"variable","parent":"col","key":"a","name":"Colour/Brand","kind":"color","values":{"m1":"#0b3d5c"}}},
             {"op":"create","node":{"id":"home","type":"frame","parent":"page-1","key":"a","name":"Home","x":0,"y":0,"w":1440,"h":900,"layout":"column"}},
             {"op":"create","node":{"id":"hero","type":"frame","parent":"home","key":"a","name":"Hero","w":1440,"h":500,"fill":{"color":"#0b3d5c"}}},
             {"op":"create","node":{"id":"footer","type":"frame","parent":"home","key":"b","name":"Footer","w":1440,"h":100}},
             {"op":"create","node":{"id":"card","type":"component","parent":"page-1","key":"b","name":"Card","x":1600,"y":0,"w":300,"h":200,"layout":"column"}},
             {"op":"create","node":{"id":"card-title","type":"text","parent":"card","key":"a","name":"Title","text":"Title","fontSize":22}},
             {"op":"create","node":{"id":"card1","type":"instance","parent":"hero","key":"a","componentId":"card","x":40,"y":40,"w":300,"h":200}}]
            """));
        return d;
    }

    [Fact]
    public void Edits_become_operations_with_real_ids_keys_and_overrides()
    {
        var doc = Doc();
        var edits = Ops("""
            [{"action":"create","ref":"t","type":"frame","parent":"home","after":"hero","props":{"name":"Testimonials","w":1440,"h":300,"layout":"row","gap":24,"vars":{"fill":"v-brand"}}},
             {"action":"instance","ref":"c1","component":"card","parent":"t","props":{"w":300,"h":200}},
             {"action":"update","id":"c1/card-title","props":{"text":"“Great care.”"}},
             {"action":"create","type":"text","parent":"t","after":"start","props":{"text":"What patients say","fontSize":32}},
             {"action":"create","type":"image","parent":"t","props":{"name":"Photo"}},
             {"action":"update","id":"card1/card-title","props":{"text":"Cardiology"}},
             {"action":"update","id":"hero","props":{"h":420,"onClick":{"to":"t"}}},
             {"action":"move","id":"footer","parent":"home","after":"start"},
             {"action":"delete","id":"nonexistent-but-gone"}]
            """);
        var p = DesignEdits.Translate(doc, "Added a testimonials section.", edits);
        Assert.Equal(4, p.Created);
        Assert.Equal(4, p.Changed);   // the new instance's override, card1, hero, footer
        Assert.Contains(p.Notes, n => n.Contains("image"));

        doc.Apply(p.Ops);   // applies cleanly to the real document
        var section = doc.Nodes.Values.Single(n => n["name"]?.ToString() == "Testimonials");
        var sid = section["id"]!.ToString();
        Assert.StartsWith("ai", sid);
        var home = DesignContext.Children(doc, "home").Select(n => n["id"]!.ToString()).ToList();
        Assert.Equal(["footer", "hero", sid], home);   // footer moved first; the section after the hero
        var kids = DesignContext.Children(doc, sid).ToList();
        Assert.Equal("What patients say", kids[0]["text"]!.ToString());
        Assert.Equal("card", kids[1]["componentId"]!.ToString());
        Assert.Equal("“Great care.”", kids[1]["overrides"]!["card-title"]!["text"]!.ToString());
        Assert.Equal("Cardiology", doc.Get("card1")!["overrides"]!["card-title"]!["text"]!.ToString());
        Assert.Equal(sid, doc.Get("hero")!["onClick"]!["to"]!.ToString());
    }

    [Fact]
    public void Edits_that_would_not_apply_are_refused_with_their_number()
    {
        var doc = Doc();
        var e = Assert.Throws<DocumentException>(() => DesignEdits.Translate(doc, "", Ops("""[{"action":"update","id":"hero","props":{"h":10}},{"action":"create","type":"page","parent":"home"}]""")));
        Assert.StartsWith("Edit 2:", e.Message);
        e = Assert.Throws<DocumentException>(() => DesignEdits.Translate(doc, "", Ops("""[{"action":"instance","component":"card","parent":"card"}]""")));
        Assert.StartsWith("Edit 1:", e.Message);
        // A person's guard applies: someone who may only change a site can't change the shared design.
        var sid = new User { UserName = "sid", Role = Roles.Designer, Sites = "acme" };
        e = Assert.Throws<DocumentException>(() => DesignEdits.Translate(doc, "", Ops("""[{"action":"update","id":"hero","props":{"h":10}}]"""), new SiteGuard(sid, new Dictionary<string, string>())));
        Assert.Contains("shared design system", e.Message);
    }

    [Fact]
    public void The_context_outlines_the_page_components_variables_and_selection()
    {
        var text = DesignContext.Build(Doc(), "page-1", ["hero", "card1/card-title"]);
        Assert.Contains("frame \"Hero\" #hero", text);
        Assert.Contains("fill#0b3d5c", text);
        Assert.Contains("instance \"Card\" #card1", text);
        Assert.Contains("\"Card\" #card 300×200", text);
        Assert.Contains("#v-brand \"Colour/Brand\" color = \"#0b3d5c\"", text);
        Assert.Contains("inside instance #card1", text);
        Assert.Contains("\"id\":\"hero\"", text);
    }

    private sealed class FakeAi(params string[] answers) : HttpMessageHandler, IHttpClientFactory
    {
        public List<JsonObject> Requests { get; } = [];
        private int _n;
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Requests.Add((JsonObject)JsonNode.Parse(await request.Content!.ReadAsStringAsync(ct))!);
            var input = answers[Math.Min(_n++, answers.Length - 1)];
            var body = "{\"content\":[{\"type\":\"tool_use\",\"id\":\"t1\",\"name\":\"edit_design\",\"input\":" + input + "}],\"stop_reason\":\"tool_use\",\"usage\":{\"input_tokens\":10,\"output_tokens\":5}}";
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        }
    }

    [Fact]
    public async Task The_assistant_proposes_checked_changes_and_tries_again_once_when_they_would_not_apply()
    {
        var folder = Path.Combine(Path.GetTempPath(), "atelier-ai-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        try
        {
            var dee = new User { UserName = "dee", FullName = "Dee", Role = Roles.Designer };
            await store.SaveUserAsync(dee);
            var file = new DesignFile { Name = "Site", CreatedBy = dee.Id };
            await store.SaveFileAsync(file);
            await store.SaveSnapshotAsync(file.Id, 0, Doc().ToJson());
            var rooms = new RoomManager(store, NullLogger<RoomManager>.Instance);
            var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Atelier:Ai:ApiKey"] = "test" }).Build();
            var ai = new FakeAi(
                """{"reply":"Made the hero shorter.","edits":[{"action":"update","id":"nope","props":{"h":1}}]}""",
                """{"reply":"Made the hero shorter.","edits":[{"action":"update","id":"hero","props":{"h":380}}]}""");
            var svc = new DesignAssistant(rooms, store, ai, config, NullLogger<DesignAssistant>.Instance);

            var p = await svc.AskAsync(dee, file.Id, new AssistantRequest("Make the hero shorter", "page-1", ["hero"], [new("user", "Hi"), new("assistant", "Hello")], null, null), default);
            Assert.Equal("Made the hero shorter.", p.Reply);
            Assert.Equal(380, p.Ops[0]!["props"]!["h"]!.GetValue<double>());
            Assert.Equal(2, ai.Requests.Count);
            var second = ai.Requests[1]["messages"]!.AsArray();
            Assert.Contains("couldn't be applied", second[^1]!["content"]!.ToString());
            Assert.Equal("edit_design", ai.Requests[0]["tool_choice"]!["name"]!.ToString());
            Assert.Contains("#hero", ai.Requests[0]["messages"]!.AsArray()[^1]!["content"]!.ToJsonString());
            // Nothing was applied: the draft is unchanged until the editor applies the proposal.
            Assert.Equal(500, Document.FromJson(await rooms.ReadJsonAsync(file.Id)).Get("hero")!["h"]!.GetValue<double>());

            var viewer = new User { UserName = "vic", Role = Roles.Viewer };
            await Assert.ThrowsAsync<ApiException>(() => svc.AskAsync(viewer, file.Id, new AssistantRequest("x", null, null, null, null, null), default));
            var off = new DesignAssistant(rooms, store, ai, new ConfigurationBuilder().Build(), NullLogger<DesignAssistant>.Instance);
            Assert.Equal(503, (await Assert.ThrowsAsync<ApiException>(() => off.AskAsync(dee, file.Id, new AssistantRequest("x", null, null, null, null, null), default))).Status);
        }
        finally { try { Directory.Delete(folder, true); } catch (IOException) { } }
    }
}
