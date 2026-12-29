using System.Collections.Concurrent;
using System.Net.Mail;
using System.Text.Json.Nodes;
using System.Threading.Channels;
using Atelier.Core;

namespace Atelier.Server;

/// <summary>Email settings (Atelier:Email): an SMTP server. Without a host, no email is sent (the bell still works).</summary>
public sealed class EmailOptions
{
    public string Host { get; set; } = "";
    public int Port { get; set; } = 587;
    public bool UseSsl { get; set; } = true;
    public string User { get; set; } = "";
    public string Password { get; set; } = "";
    public string From { get; set; } = "";
    public string FromName { get; set; } = "Atelier";
    public bool Configured => Host.Length > 0 && From.Length > 0;
}

/// <summary>
/// Sends notifications by email and to webhooks in the background (a slow mail server never holds up a request), with three
/// tries each. Links are absolute: Atelier:PublicUrl, else the address the request that caused it came to.
/// </summary>
public sealed class BackgroundOutbox(IAtelierStore store, IHttpClientFactory http, IConfiguration config, IHttpContextAccessor context, ILogger<BackgroundOutbox> log)
    : BackgroundService, INotificationOutbox
{
    private readonly Channel<(NotificationEvent Ev, IReadOnlyList<User> To, string Base, Guid? Only)> _queue =
        Channel.CreateBounded<(NotificationEvent, IReadOnlyList<User>, string, Guid?)>(new BoundedChannelOptions(2000) { FullMode = BoundedChannelFullMode.DropOldest });
    /// <summary>The last delivery to each webhook (for the admin page): when, and the error if it failed.</summary>
    public ConcurrentDictionary<Guid, (DateTime Utc, string? Error)> WebhookStatus { get; } = new();
    public (DateTime Utc, string? Error)? LastEmail { get; private set; }

    public EmailOptions Email => config.GetSection("Atelier:Email").Get<EmailOptions>() ?? new();

    private string BaseUrl()
    {
        if (config["Atelier:PublicUrl"] is { Length: > 0 } u) return u.TrimEnd('/');
        var r = context.HttpContext?.Request;
        return r is null ? "" : $"{r.Scheme}://{r.Host}";
    }

    public void Enqueue(NotificationEvent ev, IReadOnlyList<User> recipients) => _queue.Writer.TryWrite((ev, recipients, BaseUrl(), null));

    /// <summary>Sends to one webhook only (the admin's Test button).</summary>
    public void EnqueueFor(Guid webhook, NotificationEvent ev) => _queue.Writer.TryWrite((ev, [], BaseUrl(), webhook));

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        await foreach (var (ev, to, baseUrl, only) in _queue.Reader.ReadAllAsync(stop))
        {
            try
            {
                if (only is null) foreach (var u in to.Where(u => u.EmailNotifications && u.Email.Contains('@'))) await TryAsync(() => SendEmailAsync(u, ev, baseUrl, stop), e => LastEmail = (DateTime.UtcNow, e), stop);
                foreach (var w in (await store.ListWebhooksAsync(stop)).Where(w => only is null ? !ev.Private && w.Enabled && (w.Events.Count == 0 || w.Events.Contains(ev.Kind)) : w.Id == only))
                    await TryAsync(() => PostAsync(w, ev, baseUrl, stop), e => WebhookStatus[w.Id] = (DateTime.UtcNow, e), stop);
            }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "Couldn't send the {Kind} notification.", ev.Kind); }
        }
    }

    private async Task TryAsync(Func<Task> send, Action<string?> result, CancellationToken stop)
    {
        for (var attempt = 1; ; attempt++)
        {
            try { await send(); result(null); return; }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                if (attempt == 3) { result(e.Message); log.LogWarning("Notification not delivered after 3 tries: {Error}", e.Message); return; }
                await Task.Delay(TimeSpan.FromSeconds(attempt * 5), stop);
            }
        }
    }

    private async Task SendEmailAsync(User to, NotificationEvent ev, string baseUrl, CancellationToken ct)
    {
        var o = Email;
        if (!o.Configured) return;
        using var client = new SmtpClient(o.Host, o.Port) { EnableSsl = o.UseSsl };
        if (o.User.Length > 0) client.Credentials = new System.Net.NetworkCredential(o.User, o.Password);
        var link = baseUrl + ev.Url;
        var body = $"{ev.Title}\n\n{(ev.Text.Length > 0 ? ev.Text + "\n\n" : "")}{(ev.FileName.Length > 0 ? $"File: {ev.FileName}\n" : "")}Open: {link}\n\n—\nYou get these because of your Atelier role. Turn email off in Atelier: your initials → Notifications.";
        using var msg = new MailMessage(new MailAddress(o.From, o.FromName), new MailAddress(to.Email, to.FullName.Length > 0 ? to.FullName : to.UserName))
        {
            Subject = ev.Title.Length > 150 ? ev.Title[..150] + "…" : ev.Title,
            Body = body,
        };
        await client.SendMailAsync(msg, ct);
    }

    private async Task PostAsync(Webhook w, NotificationEvent ev, string baseUrl, CancellationToken ct)
    {
        var link = baseUrl + ev.Url;
        JsonNode payload = w.Kind switch
        {
            // Slack incoming webhooks (and Mattermost, Google Chat, Discord's /slack endpoint) take "text" with <url|label> links.
            "slack" => new JsonObject { ["text"] = $"*{Esc(ev.Title)}*{(ev.Text.Length > 0 ? "\n" + Esc(ev.Text) : "")}\n<{link}|Open in Atelier>" },
            // A Teams channel workflow ("When a Teams webhook request is received") posts the Adaptive Card it's given.
            "teams" => new JsonObject
            {
                ["type"] = "message",
                ["attachments"] = new JsonArray(new JsonObject
                {
                    ["contentType"] = "application/vnd.microsoft.card.adaptive",
                    ["content"] = new JsonObject
                    {
                        ["type"] = "AdaptiveCard", ["version"] = "1.4", ["$schema"] = "http://adaptivecards.io/schemas/adaptive-card.json",
                        ["body"] = new JsonArray(
                            new JsonObject { ["type"] = "TextBlock", ["text"] = ev.Title, ["weight"] = "Bolder", ["wrap"] = true },
                            new JsonObject { ["type"] = "TextBlock", ["text"] = ev.Text, ["wrap"] = true, ["isSubtle"] = true }),
                        ["actions"] = new JsonArray(new JsonObject { ["type"] = "Action.OpenUrl", ["title"] = "Open in Atelier", ["url"] = link }),
                    },
                }),
            },
            _ => new JsonObject { ["kind"] = ev.Kind, ["title"] = ev.Title, ["text"] = ev.Text, ["url"] = link, ["by"] = ev.By, ["file"] = ev.FileName, ["utc"] = DateTime.UtcNow },
        };
        // A plain body with its length (some webhook receivers refuse chunked requests).
        using var body = new StringContent(payload.ToJsonString(), System.Text.Encoding.UTF8, "application/json");
        using var res = await http.CreateClient(nameof(BackgroundOutbox)).PostAsync(w.Url, body, ct);
        if (!res.IsSuccessStatusCode) throw new HttpRequestException($"{(int)res.StatusCode} {res.ReasonPhrase}");
    }

    private static string Esc(string s) => s.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;");

    /// <summary>Webhook addresses: https, or http for this machine (testing).</summary>
    public static bool ValidUrl(string? url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u) && (u.Scheme == Uri.UriSchemeHttps || (u.Scheme == Uri.UriSchemeHttp && u.IsLoopback)) && url!.Length <= 2000;
}
