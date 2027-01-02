using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Atelier.Core;

namespace Atelier.Server;

/// <summary>Atelier:Ai settings. Without an API key the assistant is off.</summary>
public sealed class AssistantOptions
{
    public string ApiKey { get; set; } = "";
    public string BaseUrl { get; set; } = "https://api.anthropic.com";
    public string Model { get; set; } = "claude-opus-5-5";
    public int MaxTokens { get; set; } = 16000;
    public bool Enabled => ApiKey.Length > 0;
    public static AssistantOptions From(IConfiguration config) => config.GetSection("Atelier:Ai").Get<AssistantOptions>() ?? new();
}

public sealed record AssistantTurn(string Role, string Text);
public sealed record AssistantRequest(string Message, string? PageId, string[]? Selection, AssistantTurn[]? History, string? Picture, string? Breakpoint);

/// <summary>
/// The design assistant: a person describes a change, the model answers with edits (tool <c>edit_design</c>) that are turned
/// into operations by <see cref="DesignEdits"/> and checked against the live draft with the person's guard. Nothing is
/// applied here: the editor shows the proposal and applies it through the normal (undoable, permission-checked) path.
/// </summary>
public sealed class DesignAssistant(RoomManager rooms, IAtelierStore store, IHttpClientFactory http, IConfiguration config, ILogger<DesignAssistant> log)
{
    private const string System = """
        You are the design assistant in Atelier, a collaborative design tool for websites. A designer asks for a change and you make
        it with the edit_design tool: always call it once, with a short reply (what you did, or the question you need answered) and
        the edits (none when you're only answering a question). The designer reviews your edits before they're applied.

        The file: pages hold top-level frames (screens) and components; frames and components hold layers. Node types: frame, rect,
        ellipse, text, image, component, instance. Props (omit what you don't need):
        - name; x, y, w, h (relative to the parent's top left); visible; opacity 0–1; rotation; clip (frames cut off overflow)
        - fill {color "#rrggbb", opacity?}; stroke {color, width}; radius; effects [{type "drop"|"inner", x, y, blur, spread, color "#rrggbbaa"}]
        - auto layout on frames/components: layout "row"|"column"|"none", gap, padT, padR, padB, padL, justify "start"|"center"|"end"|"between",
          align "start"|"center"|"end". Children of an auto layout frame are placed by it (don't give them x/y); their sizeX/sizeY is
          "fixed" (w/h), "hug" (fit content) or "fill" (share the space). absolute: true takes a child out of the flow.
        - text: text, fontSize, fontWeight (400, 600, 700…), fontFamily (CSS, e.g. "\"Inter\", system-ui"), italic, lineHeight (multiple,
          e.g. 1.4), letterSpacing (px), textAlign "left"|"center"|"right", textSize "auto-width"|"auto-height"|"fixed", fill for its colour;
          runs [{start, end, fontWeight?, italic?, underline?, strike?, color? "#rrggbb", href?}] style parts of the text (character offsets)
        - mask: true on a rect, ellipse, vector or frame: it isn't drawn, and its outline clips the layers above it in the same parent
        - image: fit "fill"|"fit" (you can't add pictures; leave them for the designer)
        - vars: bind props to variables: {"fill": "<variable id>", "stroke": …, "fontSize": …, "gap": …, "radius": …}
        - onClick {to: "<frame id>", transition "instant"|"dissolve"|"smart"|"slide-left"|"slide-right"|"slide-up"|"slide-down", duration ms,
          action? "overlay" (with position "center"|"top"|"bottom"|"left"|"right", closeOutside, backdrop "#rrggbbaa") | "back" | "close" |
          "url" (with url "https://…", to "")} for prototypes
        - description (components), cmsName / cmsType "text"|"multiline"|"rich"|"none" (content fields of layers inside components)

        Edits (in order; later edits can use the refs of earlier ones):
        - {action "create", ref "new-1", type, parent "<id or ref>", after "<sibling id or ref>"|"start" (default: last), props {…}}
        - {action "instance", ref, component "<component id>", parent, after, props {x, y, w, h, overrides?}} places a component
        - {action "update", id, props {…}}: props set to null are removed. A layer inside an instance is "<instance id>/<layer id>"
          (the ids shown in the component's outline); updating it changes only that instance (an override).
        - {action "move", id, parent, after}
        - {action "delete", id}

        Good work here:
        - Use the file's components (instances) and variables (vars) instead of copying their looks; match the existing style
          (spacing, type sizes, colours, corner radii) shown in the outline.
        - Prefer auto layout for new sections, with sensible names ("Testimonials", "Card title"), and put new content where the
          designer is looking (the selection, or the page being worked on).
        - Frames keep their height unless their sizeY is "hug": when you add to a frame (or make content taller), grow it and its
          ancestors by as much (update h), so nothing ends up cut off below a page frame's bottom edge.
        - Keep edits small and precise; don't rebuild what you can change. Don't touch linked library pages.
        - Don't invent facts or real people's names; use neutral sample text (or the file's own) that reads naturally.
        - If the request is unclear or would destroy a lot of work, ask in reply with no edits.
        """;

    private static readonly JsonElement Tool = JsonDocument.Parse("""
        {
          "name": "edit_design",
          "description": "Reply to the designer and propose edits to the file.",
          "input_schema": {
            "type": "object",
            "properties": {
              "reply": { "type": "string", "description": "What you did or what you need to know, in one to three sentences." },
              "edits": {
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "action": { "type": "string", "enum": ["create", "instance", "update", "move", "delete"] },
                    "ref": { "type": "string" }, "id": { "type": "string" }, "type": { "type": "string" },
                    "parent": { "type": "string" }, "after": { "type": "string" }, "component": { "type": "string" },
                    "props": { "type": "object" }
                  },
                  "required": ["action"]
                }
              }
            },
            "required": ["reply", "edits"]
          }
        }
        """).RootElement.Clone();

    public bool Enabled => AssistantOptions.From(config).Enabled;

    public async Task<DesignProposal> AskAsync(User user, Guid fileId, AssistantRequest req, CancellationToken ct)
    {
        var o = AssistantOptions.From(config);
        if (!o.Enabled) throw new ApiException(503, "The design assistant isn't set up: an admin adds an Anthropic API key (Atelier:Ai:ApiKey).");
        if (!Roles.CanEdit(user.Role)) throw new ApiException(403, "Viewers can't change designs.");
        var message = (req.Message ?? "").Trim();
        if (message.Length is 0 or > 4000) throw new ApiException(400, "Say what you'd like changed (up to 4,000 characters).");

        var doc = Document.FromJson(await rooms.ReadJsonAsync(fileId, ct));
        var siteNames = (await store.ListSitesAsync()).ToDictionary(x => x.Key, x => x.Name);
        var guard = new Guards(new SiteGuard(user, siteNames), new LibraryGuard());
        var context = DesignContext.Build(doc, req.PageId, req.Selection ?? []);
        var where = (req.Selection?.Length ?? 0) > 0 ? $"Selected: {string.Join(", ", req.Selection!.Take(20).Select(s => "#" + s))}." : "Nothing is selected.";
        if (!string.IsNullOrEmpty(req.Breakpoint)) where += $" They're looking at the {req.Breakpoint} breakpoint; layout edits to responsive frames go to it.";

        var messages = new JsonArray();
        foreach (var t in (req.History ?? []).TakeLast(12))
            if (t.Text.Length > 0) messages.Add(new JsonObject { ["role"] = t.Role == "assistant" ? "assistant" : "user", ["content"] = t.Text.Length > 4000 ? t.Text[..4000] : t.Text });
        // The API wants turns to alternate, starting with the person.
        messages = Alternate(messages);
        var content = new JsonArray();
        if (Picture(req.Picture) is { } png)
            content.Add(new JsonObject { ["type"] = "image", ["source"] = new JsonObject { ["type"] = "base64", ["media_type"] = "image/png", ["data"] = png } });
        content.Add(new JsonObject { ["type"] = "text", ["text"] = $"<file>\n{context}\n</file>\n\n{where}\n\n<request>\n{message}\n</request>" });
        if (messages.Count > 0 && messages[^1]!["role"]!.ToString() == "user") messages.RemoveAt(messages.Count - 1);
        messages.Add(new JsonObject { ["role"] = "user", ["content"] = content });

        for (var attempt = 0; ; attempt++)
        {
            var (reply, edits, usage) = await CallAsync(o, messages, ct);
            try
            {
                var proposal = DesignEdits.Translate(doc, reply, edits, guard);
                log.LogInformation("Design assistant for {User} on {File}: {Ops} operations ({Usage}).", user.UserName, fileId, proposal.Ops.Count, usage);
                return proposal;
            }
            catch (DocumentException e) when (attempt == 0)
            {
                // One more try, telling the model what didn't apply.
                messages.Add(new JsonObject { ["role"] = "assistant", ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = $"(My edits: {Clip(edits.ToJsonString(), 6000)})" }) });
                messages.Add(new JsonObject { ["role"] = "user", ["content"] = $"Those edits couldn't be applied: {e.Message} Please fix that and call edit_design again with the complete set of edits." });
            }
            catch (DocumentException e) { throw new ApiException(422, $"The assistant's changes couldn't be applied ({e.Message}). Try rephrasing, or select what to change."); }
        }
    }

    private async Task<(string Reply, JsonArray Edits, string Usage)> CallAsync(AssistantOptions o, JsonArray messages, CancellationToken ct)
    {
        var body = new JsonObject
        {
            ["model"] = o.Model, ["max_tokens"] = o.MaxTokens, ["system"] = System,
            ["tools"] = new JsonArray(JsonNode.Parse(Tool.GetRawText())), ["tool_choice"] = new JsonObject { ["type"] = "tool", ["name"] = "edit_design" },
            ["messages"] = messages.DeepClone(),
        };
        using var msg = new HttpRequestMessage(HttpMethod.Post, o.BaseUrl.TrimEnd('/') + "/v1/messages") { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
        msg.Headers.Add("x-api-key", o.ApiKey);
        msg.Headers.Add("anthropic-version", "2023-06-01");
        HttpResponseMessage res;
        try { res = await http.CreateClient("anthropic").SendAsync(msg, ct); }
        catch (HttpRequestException e) { throw new ApiException(502, "The AI service couldn't be reached: " + e.Message); }
        using (res)
        {
            var text = await res.Content.ReadAsStringAsync(ct);
            if (!res.IsSuccessStatusCode)
            {
                var detail = JsonNode.Parse(text) is JsonObject err ? err["error"]?["message"]?.ToString() : null;
                throw new ApiException((int)res.StatusCode is 429 or 529 ? 429 : 502, "The AI service said: " + (detail ?? res.ReasonPhrase));
            }
            var answer = JsonNode.Parse(text) as JsonObject ?? throw new ApiException(502, "The AI service's answer couldn't be read.");
            if (answer["stop_reason"]?.ToString() == "refusal") throw new ApiException(422, "The assistant declined that request.");
            var use = (answer["content"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(c => c["type"]?.ToString() == "tool_use" && c["name"]?.ToString() == "edit_design");
            var input = use?["input"] as JsonObject ?? throw new ApiException(502, answer["stop_reason"]?.ToString() == "max_tokens" ? "That change was too big to describe in one go. Ask for part of it." : "The assistant didn't propose anything. Try again.");
            var usage = $"{answer["usage"]?["input_tokens"]} in, {answer["usage"]?["output_tokens"]} out";
            return (input["reply"]?.ToString() ?? "", input["edits"] as JsonArray ?? [], usage);
        }
    }

    private static JsonArray Alternate(JsonArray turns)
    {
        var out_ = new JsonArray();
        foreach (var t in turns.OfType<JsonObject>())
        {
            if (out_.Count == 0 && t["role"]!.ToString() != "user") continue;
            if (out_.Count > 0 && out_[^1]!["role"]!.ToString() == t["role"]!.ToString())
                out_[^1]!["content"] = out_[^1]!["content"]!.ToString() + "\n\n" + t["content"]!.ToString();
            else out_.Add(t.DeepClone());
        }
        return out_;
    }

    /// <summary>A PNG data URL or base64 from the editor (a picture of what the designer is looking at), checked and capped.</summary>
    private static string? Picture(string? data)
    {
        if (string.IsNullOrEmpty(data)) return null;
        var b64 = data.StartsWith("data:image/png;base64,", StringComparison.Ordinal) ? data[22..] : data;
        if (b64.Length > 4_000_000) return null;
        try
        {
            var bytes = Convert.FromBase64String(b64);
            return bytes.Length > 8 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47 ? b64 : null;
        }
        catch (FormatException) { return null; }
    }

    private static string Clip(string s, int max) => s.Length <= max ? s : s[..max] + "…";
}
