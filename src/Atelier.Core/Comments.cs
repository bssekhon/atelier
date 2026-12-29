using System.Text.RegularExpressions;

namespace Atelier.Core;

/// <summary>
/// A conversation pinned on the canvas: on a page, at a point (relative to a layer when it was dropped on one, so it moves with
/// it). Kept outside the document, so comments never count as design changes and never need approving.
/// </summary>
public sealed class CommentThread
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid FileId { get; set; }
    public int Number { get; set; }
    public string PageId { get; set; } = "";
    /// <summary>The layer it's pinned to (x and y are then from that layer's top left); null: x and y are on the page.</summary>
    public string? NodeId { get; set; }
    public double X { get; set; }
    public double Y { get; set; }
    /// <summary>Where it was on the page when pinned: used where its layer doesn't exist (an approved version without it, or deleted).</summary>
    public double PageX { get; set; }
    public double PageY { get; set; }
    public bool Resolved { get; set; }
    public string ResolvedBy { get; set; } = "";
    public DateTime? ResolvedUtc { get; set; }
    public DateTime CreatedUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedUtc { get; set; } = DateTime.UtcNow;
    public List<CommentMessage> Messages { get; set; } = [];
}

public sealed class CommentMessage
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ById { get; set; }
    public string By { get; set; } = "";
    public string Text { get; set; } = "";
    /// <summary>The people @mentioned (they're told, and the text shows their names).</summary>
    public List<Guid> Mentions { get; set; } = [];
    public DateTime Utc { get; set; } = DateTime.UtcNow;
}

public sealed class CommentException(int status, string message) : Exception(message) { public int Status { get; } = status; }

/// <summary>
/// Canvas comments. Everyone who can see a file comments on it (Viewers too, on the approved version). Authors delete their own
/// messages, Admins anyone's; anyone who can comment resolves or reopens a thread. People @mentioned and everyone already in a
/// thread are told about new messages (only people who can see the file).
/// </summary>
public sealed class CommentService(IAtelierStore store, NotificationService? notes = null)
{
    public const int MaxText = 4000;
    private static readonly Regex IdPattern = new("^[A-Za-z0-9:_/-]{1,200}$");

    private static string Name(User u) => u.FullName.Length > 0 ? u.FullName : u.UserName;

    private async Task<DesignFile> FileAsync(User user, Guid fileId, CancellationToken ct)
    {
        var f = await store.GetFileAsync(fileId, ct);
        if (f is null || !await FileVisibility.CanSeeAsync(store, user, fileId, ct)) throw new CommentException(404, "There's no such file.");
        return f;
    }

    private async Task<CommentThread> ThreadAsync(User user, Guid fileId, Guid id, CancellationToken ct)
    {
        await FileAsync(user, fileId, ct);
        return await store.GetCommentAsync(fileId, id, ct) ?? throw new CommentException(404, "There's no such comment.");
    }

    private static double? Finite(double? v) => v is { } d && double.IsFinite(d) && Math.Abs(d) <= 1e7 ? d : null;

    private static string Text(string? text)
    {
        var t = (text ?? "").Trim();
        if (t.Length == 0) throw new CommentException(400, "Write something first.");
        if (t.Length > MaxText) throw new CommentException(400, $"Comments are at most {MaxText} characters.");
        return t;
    }

    /// <summary>The people mentioned who can see the file (anyone else is dropped).</summary>
    private async Task<List<User>> MentionedAsync(DesignFile file, IEnumerable<Guid>? ids, CancellationToken ct)
    {
        var want = (ids ?? []).Distinct().Take(50).ToHashSet();
        if (want.Count == 0) return [];
        var projects = await FileVisibility.ProjectsAsync(store, ct);
        return (await store.ListUsersAsync(ct)).Where(u => u.Enabled && want.Contains(u.Id) && FileVisibility.CanSee(u, file, projects)).ToList();
    }

    public async Task<IReadOnlyList<CommentThread>> ListAsync(User user, Guid fileId, CancellationToken ct = default)
    {
        await FileAsync(user, fileId, ct);
        return (await store.ListCommentsAsync(fileId, ct)).OrderBy(t => t.Number).ToList();
    }

    public async Task<CommentThread> CreateAsync(User user, Guid fileId, string? pageId, string? nodeId, double x, double y, string? text, IEnumerable<Guid>? mentions, CancellationToken ct = default, double? pageX = null, double? pageY = null)
    {
        var file = await FileAsync(user, fileId, ct);
        if (pageId is null || !IdPattern.IsMatch(pageId)) throw new CommentException(400, "Say which page the comment is on.");
        if (nodeId is not null && !IdPattern.IsMatch(nodeId)) throw new CommentException(400, "That layer id isn't valid.");
        if (!double.IsFinite(x) || !double.IsFinite(y) || Math.Abs(x) > 1e7 || Math.Abs(y) > 1e7) throw new CommentException(400, "The comment's position isn't valid.");
        var who = await MentionedAsync(file, mentions, ct);
        var existing = await store.ListCommentsAsync(fileId, ct);
        var t = new CommentThread
        {
            FileId = fileId, Number = existing.Count == 0 ? 1 : existing.Max(c => c.Number) + 1, PageId = pageId, NodeId = nodeId, X = Math.Round(x, 2), Y = Math.Round(y, 2),
            PageX = Math.Round(Finite(pageX) ?? x, 2), PageY = Math.Round(Finite(pageY) ?? y, 2),
            Messages = [new CommentMessage { ById = user.Id, By = Name(user), Text = Text(text), Mentions = who.Select(u => u.Id).ToList() }],
        };
        await store.SaveCommentAsync(t, ct);
        if (notes != null) await notes.CanvasCommentAsync(file, t, t.Messages[0], user, who, ct);
        return t;
    }

    public async Task<CommentThread> ReplyAsync(User user, Guid fileId, Guid id, string? text, IEnumerable<Guid>? mentions, CancellationToken ct = default)
    {
        var file = await FileAsync(user, fileId, ct);
        var t = await ThreadAsync(user, fileId, id, ct);
        if (t.Messages.Count >= 500) throw new CommentException(400, "This thread is full: start a new comment.");
        var who = await MentionedAsync(file, mentions, ct);
        var m = new CommentMessage { ById = user.Id, By = Name(user), Text = Text(text), Mentions = who.Select(u => u.Id).ToList() };
        t.Messages.Add(m);
        // A reply reopens a resolved thread: someone has more to say.
        if (t.Resolved) { t.Resolved = false; t.ResolvedBy = ""; t.ResolvedUtc = null; }
        t.UpdatedUtc = DateTime.UtcNow;
        await store.SaveCommentAsync(t, ct);
        if (notes != null) await notes.CanvasCommentAsync(file, t, m, user, who, ct);
        return t;
    }

    public async Task<CommentThread> ResolveAsync(User user, Guid fileId, Guid id, bool resolved, CancellationToken ct = default)
    {
        var t = await ThreadAsync(user, fileId, id, ct);
        t.Resolved = resolved;
        t.ResolvedBy = resolved ? Name(user) : "";
        t.ResolvedUtc = resolved ? DateTime.UtcNow : null;
        t.UpdatedUtc = DateTime.UtcNow;
        await store.SaveCommentAsync(t, ct);
        return t;
    }

    /// <summary>Moves a pin (anyone who can comment, as with resolving).</summary>
    public async Task<CommentThread> MoveAsync(User user, Guid fileId, Guid id, string? pageId, string? nodeId, double x, double y, CancellationToken ct = default, double? pageX = null, double? pageY = null)
    {
        var t = await ThreadAsync(user, fileId, id, ct);
        if (pageId is null || !IdPattern.IsMatch(pageId) || (nodeId is not null && !IdPattern.IsMatch(nodeId)) || !double.IsFinite(x) || !double.IsFinite(y))
            throw new CommentException(400, "That position isn't valid.");
        (t.PageId, t.NodeId, t.X, t.Y) = (pageId, nodeId, Math.Round(x, 2), Math.Round(y, 2));
        (t.PageX, t.PageY) = (Math.Round(Finite(pageX) ?? x, 2), Math.Round(Finite(pageY) ?? y, 2));
        t.UpdatedUtc = DateTime.UtcNow;
        await store.SaveCommentAsync(t, ct);
        return t;
    }

    /// <summary>Deletes one message (its author or an Admin); deleting the first message deletes the whole thread. Returns the thread, or null when it's gone.</summary>
    public async Task<CommentThread?> DeleteMessageAsync(User user, Guid fileId, Guid id, Guid messageId, CancellationToken ct = default)
    {
        var t = await ThreadAsync(user, fileId, id, ct);
        var i = t.Messages.FindIndex(m => m.Id == messageId);
        if (i < 0) throw new CommentException(404, "There's no such message.");
        if (t.Messages[i].ById != user.Id && user.Role != Roles.Admin) throw new CommentException(403, "Only the author or an Admin deletes a message.");
        if (i == 0)
        {
            // The thread's opening message takes the thread with it: only its author (or an Admin) may, and only when the others are theirs too.
            if (user.Role != Roles.Admin && t.Messages.Any(m => m.ById != user.Id)) throw new CommentException(403, "Others have replied: resolve the thread instead, or ask an Admin to delete it.");
            await store.DeleteCommentAsync(fileId, id, ct);
            return null;
        }
        t.Messages.RemoveAt(i);
        t.UpdatedUtc = DateTime.UtcNow;
        await store.SaveCommentAsync(t, ct);
        return t;
    }
}
