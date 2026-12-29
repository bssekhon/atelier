namespace Atelier.Core;

/// <summary>What happened, for every channel: the bell, email and chat webhooks.</summary>
/// <param name="Private">About a file in a private project: only the people told hear of it, not shared channels (webhooks).</param>
public sealed record NotificationEvent(string Kind, string Title, string Text, string Url, string By, string FileName, bool Private = false);

/// <summary>Sends notifications outside Atelier (email, webhooks). The server's sends in the background; tests use none.</summary>
public interface INotificationOutbox
{
    void Enqueue(NotificationEvent ev, IReadOnlyList<User> recipients);
}

public sealed class NoOutbox : INotificationOutbox
{
    public void Enqueue(NotificationEvent ev, IReadOnlyList<User> recipients) { }
}

/// <summary>
/// Who hears about what. Reviews: the people asked and the approvers who could decide hear of a new review; everyone taking
/// part (the requester, the people asked, whoever commented or decided) hears of comments, decisions and updates. Restored
/// versions: everyone who works on the restored parts. Nobody is told about their own actions, and nobody hears about a file
/// they can't see (one in a private project they aren't a member of).
/// </summary>
public sealed class NotificationService(IAtelierStore store, INotificationOutbox outbox)
{
    public const string Requested = "review-requested", Shared = "review-shared", Comment = "review-comment", ChangesRequested = "changes-requested",
        Updated = "review-updated", Approved = "review-approved", Withdrawn = "review-withdrawn", Restored = "version-restored", Test = "test",
        CanvasComment = "canvas-comment", Mentioned = "mentioned";
    public static readonly string[] Kinds = [Requested, Shared, Comment, ChangesRequested, Updated, Approved, Withdrawn, Restored, CanvasComment, Mentioned];

    private static string Name(User u) => u.FullName.Length > 0 ? u.FullName : u.UserName;

    public async Task ReviewAsync(string kind, Review r, User actor, string? text = null, IReadOnlyCollection<Guid>? only = null, CancellationToken ct = default)
    {
        var (users, file, priv) = await AudienceAsync(r.FileId, ct);
        var deciders = users.Where(u => ReviewService.CanDecide(u, r)).Select(u => u.Id);
        var taking = r.Events.Select(e => e.ById).Append(r.RequestedById).Concat(r.ReviewerIds);
        IEnumerable<Guid> ids = kind switch
        {
            Requested => r.ReviewerIds.Concat(deciders),
            Shared => only ?? [],
            Updated => taking.Concat(deciders),
            _ => taking,
        };
        var who = Name(actor);
        var t = $"#{r.Number} {r.Title}";
        var title = kind switch
        {
            Requested => $"{who} asked for a review: {t}",
            Shared => $"{who} shared a review with you: {t}",
            Comment => $"{who} commented on {t}",
            ChangesRequested => $"{who} asked for changes to {t}",
            Updated => $"{who} updated {t} for another look",
            Approved => $"{who} approved {t}",
            Withdrawn => $"{who} withdrew {t}",
            _ => $"{who}: {t}",
        };
        await SendAsync(new NotificationEvent(kind, title, text ?? "", $"/reviews/{r.Id}", who, file, priv), users, ids, actor, ct);
    }

    public async Task RestoredAsync(Guid fileId, ApprovedVersion v, User actor, CancellationToken ct = default)
    {
        var (users, file, priv) = await AudienceAsync(fileId, ct);
        var ids = users.Where(u => Roles.CanEdit(u.Role) && (v.Parts.Count == 0 || v.Parts.Any(u.CanWorkOn))).Select(u => u.Id);
        var title = $"{Name(actor)} restored version {v.RestoredFrom} of {file} (now approved version {v.Number})";
        await SendAsync(new NotificationEvent(Restored, title, v.Note, $"/files/{fileId}/history", Name(actor), file, priv), users, ids, actor, ct);
    }

    /// <summary>A canvas comment: the people @mentioned hear "mentioned you"; everyone else already in the thread hears of the reply.</summary>
    public async Task CanvasCommentAsync(DesignFile file, CommentThread t, CommentMessage m, User actor, IReadOnlyList<User> mentioned, CancellationToken ct = default)
    {
        var (users, name, priv) = await AudienceAsync(file.Id, ct);
        var who = Name(actor);
        var url = $"/files/{file.Id}?comment={t.Id}";
        var mentionIds = mentioned.Select(u => u.Id).ToHashSet();
        if (mentionIds.Count > 0)
            await SendAsync(new NotificationEvent(Mentioned, $"{who} mentioned you on {name}", m.Text, url, who, name, priv), users, mentionIds, actor, ct);
        var taking = t.Messages.Select(x => x.ById).Where(id => !mentionIds.Contains(id)).ToHashSet();
        if (taking.Count > 0 && t.Messages.Count > 1)
            await SendAsync(new NotificationEvent(CanvasComment, $"{who} replied to comment #{t.Number} on {name}", m.Text, url, who, name, priv), users, taking, actor, ct);
    }

    /// <summary>The people who may hear about a file (enabled, and able to see it), its name, and whether it's in a private project.</summary>
    private async Task<(List<User> Users, string File, bool Private)> AudienceAsync(Guid fileId, CancellationToken ct)
    {
        var f = await store.GetFileAsync(fileId, ct);
        var projects = await FileVisibility.ProjectsAsync(store, ct);
        var users = (await store.ListUsersAsync(ct)).Where(u => u.Enabled && (f is null || FileVisibility.CanSee(u, f, projects))).ToList();
        var priv = f?.ProjectId is { } pid && projects.TryGetValue(pid, out var p) && p.Private;
        return (users, f?.Name ?? "a file", priv);
    }

    /// <summary>A test message to one person (the bell and email), or just to the webhooks when <paramref name="to"/> is null.</summary>
    public async Task TestAsync(User actor, User? to, CancellationToken ct = default)
    {
        var ev = new NotificationEvent(Test, "Test notification from Atelier", "If you can read this, notifications reach you here.", "/", Name(actor), "");
        if (to is null) { outbox.Enqueue(ev, []); return; }
        await SendAsync(ev, [to], [to.Id], null, ct);
    }

    private async Task SendAsync(NotificationEvent ev, List<User> users, IEnumerable<Guid> ids, User? actor, CancellationToken ct)
    {
        var want = ids.ToHashSet();
        var to = users.Where(u => want.Contains(u.Id) && u.Id != actor?.Id).ToList();
        if (to.Count > 0)
            await store.SaveNotificationsAsync(to.Select(u => new Notification { UserId = u.Id, Kind = ev.Kind, Title = ev.Title, Text = Trim(ev.Text), Url = ev.Url, By = ev.By }).ToList(), ct);
        outbox.Enqueue(ev, to);
    }

    private static string Trim(string s) => s.Length > 1000 ? s[..1000] + "…" : s;
}
