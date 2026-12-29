using System.Text.Json.Nodes;
using Atelier.Core;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Atelier.Tests;

public class WorkflowTests
{
    private sealed class Conn(User user, IEditGuard? guard) : IRoomConnection
    {
        public string ConnectionId { get; } = Guid.NewGuid().ToString("N")[..8];
        public User User { get; } = user;
        public bool CanEdit => Roles.CanEdit(User.Role);
        public IEditGuard? Guard { get; } = guard;
        public List<string> Got { get; } = [];
        public void Send(string json) => Got.Add(json);
        public bool Rejected => Got.Any(g => g.Contains("\"reject\""));
    }

    private static JsonArray Ops(string json) => (JsonArray)JsonNode.Parse(json)!;

    private static readonly Dictionary<string, string> Names = new() { ["acme"] = "Acme", ["beta"] = "Beta" };

    private static Document Doc() => Document.CreateNew("Brand");

    [Fact]
    public void Designers_only_change_their_sites()
    {
        var d = Doc();
        var dana = new User { UserName = "dana", Role = Roles.Designer, Sites = "acme" };
        var guard = new SiteGuard(dana, Names);
        d.Apply(Ops("""
[{"op":"create","node":{"id":"s1","type":"site","parent":"root","key":"a","siteKey":"acme","name":"Acme"}},
                        {"op":"create","node":{"id":"p2","type":"page","parent":"root","key":"b","name":"Home","site":"acme"}},
                        {"op":"create","node":{"id":"f1","type":"frame","parent":"p2","key":"V","w":100,"h":100}}]
"""), guard);
        Assert.Equal("acme", Parts.OwnerOf(d, "f1"));
        Assert.Equal(Parts.Shared, Parts.OwnerOf(d, "page-1"));
        // The shared page, another site, and moving a page out of the site are refused (and nothing of the batch is applied).
        var v = d.Version;
        foreach (var bad in new[]
        {
            """[{"op":"create","node":{"id":"x","type":"rect","parent":"page-1","key":"V"}}]""",
            """[{"op":"set","id":"f1","props":{"w":5}},{"op":"create","node":{"id":"p3","type":"page","parent":"root","key":"c","site":"beta"}}]""",
            """[{"op":"set","id":"p2","props":{"site":"beta"}}]""",
            """[{"op":"set","id":"s1","props":{"siteKey":"beta"}}]""",
            """[{"op":"move","id":"f1","parent":"page-1","key":"W"}]""",
        })
        {
            try { d.Apply(Ops(bad), guard); throw new Exception("should be refused: " + bad); }
            catch (DocumentException) { }
        }
        Assert.Equal(v, d.Version);
        Assert.Equal(100, d.Get("f1")!["w"]!.GetValue<int>());
        // A second site node for the same key is refused even for admins.
        var admin = new SiteGuard(new User { Role = Roles.Admin }, Names);
        try { d.Apply(Ops("""[{"op":"create","node":{"id":"s2","type":"site","parent":"root","key":"z","siteKey":"acme"}}]"""), admin); throw new Exception("duplicate site"); }
        catch (DocumentException) { }
    }

    [Fact]
    public void Merging_takes_only_the_approved_parts()
    {
        var approved = Doc();
        var draft = Document.FromJson(approved.ToJson());
        draft.Apply(Ops("""
[{"op":"create","node":{"id":"s1","type":"site","parent":"root","key":"a","siteKey":"acme"}},
                            {"op":"create","node":{"id":"p2","type":"page","parent":"root","key":"b","site":"acme"}},
                            {"op":"create","node":{"id":"f1","type":"frame","parent":"p2","key":"V"}},
                            {"op":"create","node":{"id":"r1","type":"rect","parent":"page-1","key":"V","name":"Shared box"}}]
"""));
        var changes = Parts.Diff(approved, draft);
        Assert.Equal(2, changes.Count);
        Assert.Contains(changes, c => c.Part == "acme" && c.Added == 3);
        Assert.Contains(changes, c => c.Part == Parts.Shared && c.Items.Any(i => i.Name == "Shared box" && i.Change == "added"));
        var merged = Parts.Merge(approved, draft, ["acme"]);
        Assert.NotNull(merged.Get("f1"));
        Assert.Null(merged.Get("r1"));

        // A site page using a shared component that isn't approved yet can't be approved on its own.
        draft.Apply(Ops("""
[{"op":"create","node":{"id":"c1","type":"component","parent":"page-1","key":"W","name":"Hero"}},
                            {"op":"create","node":{"id":"i1","type":"instance","parent":"f1","key":"V","componentId":"c1"}}]
"""));
        try { Parts.Merge(approved, draft, ["acme"]); throw new Exception("should need shared"); }
        catch (DocumentException e) { Assert.Contains("Hero", e.Message); }
        Assert.NotNull(Parts.Merge(approved, draft, ["acme", Parts.Shared]).Get("i1"));
    }

    [Fact]
    public async Task Reviews_go_from_draft_to_approved()
    {
        var folder = Path.Combine(Path.GetTempPath(), "atelier-wf-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        try
        {
            var dana = new User { UserName = "dana", FullName = "Dana", Role = Roles.Designer, Sites = "acme" };
            var ann = new User { UserName = "ann", FullName = "Ann", Role = Roles.Approver };
            var vic = new User { UserName = "vic", FullName = "Vic", Role = Roles.Viewer };
            foreach (var u in new[] { dana, ann, vic }) await store.SaveUserAsync(u);
            var file = new DesignFile { Name = "Brand" };
            await store.SaveFileAsync(file);
            var blank = Doc().ToJson();
            await store.SaveSnapshotAsync(file.Id, 0, blank);
            await store.SaveApprovedAsync(new ApprovedVersion { FileId = file.Id, Number = 0, Json = blank });

            var rooms = new RoomManager(store, NullLogger<RoomManager>.Instance);
            var approvals = new ApprovalStore(store, rooms);
            var reviews = new ReviewService(store, rooms, approvals);
            var room = await rooms.OpenAsync(file.Id);
            var c = new Conn(dana, new SiteGuard(dana, Names));
            await room.JoinAsync(c);
            await room.SubmitAsync(c, "b1", Ops("""
[{"op":"create","node":{"id":"s1","type":"site","parent":"root","key":"a","siteKey":"acme"}},
                {"op":"create","node":{"id":"p2","type":"page","parent":"root","key":"b","site":"acme","name":"Acme home"}},
                {"op":"create","node":{"id":"f1","type":"frame","parent":"p2","key":"V","name":"Hero"}}]
"""));
            Assert.False(c.Rejected);
            await room.SubmitAsync(c, "b2", Ops("""[{"op":"set","id":"page-1","props":{"name":"Mine now"}}]"""));
            Assert.True(c.Rejected);

            // Edits stay in the draft: the approved version doesn't have them.
            Assert.Null(Document.FromJson((await approvals.GetAsync(file.Id)).Json).Get("f1"));

            var r = await reviews.CreateAsync(dana, file.Id, "Acme home", "Please look", null, [vic.Id]);
            Assert.Equal(["acme"], r.Scopes);
            Assert.Equal(1, r.Number);
            // Shared with the viewer, so they can read and comment; another viewer couldn't.
            await reviews.CommentAsync(vic, r.Id, "Love it");
            var other = new User { UserName = "x", Role = Roles.Viewer };
            await ExpectAsync(403, () => reviews.GetAsync(other, r.Id));
            // Designers can't approve; nobody approves their own; approvers can.
            await ExpectAsync(403, () => reviews.ApproveAsync(dana, r.Id, null));
            await ExpectAsync(403, () => reviews.ApproveAsync(vic, r.Id, null));
            await reviews.RequestChangesAsync(ann, r.Id, "Bigger hero");
            await ExpectAsync(409, () => reviews.ApproveAsync(ann, r.Id, null));
            await room.SubmitAsync(c, "b3", Ops("""[{"op":"set","id":"f1","props":{"h":600}}]"""));
            await reviews.UpdateAsync(dana, r.Id, "Done");
            // Draft edits after the update aren't part of what gets approved.
            await room.SubmitAsync(c, "b4", Ops("""[{"op":"set","id":"f1","props":{"name":"Later"}}]"""));
            var (done, approved) = await reviews.ApproveAsync(ann, r.Id, "Ship it");
            Assert.Equal(ReviewStatus.Approved, done.Status);
            Assert.Equal(1, approved.Number);
            var doc = Document.FromJson((await approvals.GetAsync(file.Id)).Json);
            Assert.Equal(600, doc.Get("f1")!["h"]!.GetValue<int>());
            Assert.Equal("Hero", doc.Get("f1")!["name"]!.GetValue<string>());
            Assert.Contains(done.Events, e => e.Kind == "comment" && e.By == "Vic");
            // Only the later rename is left in the draft.
            var (_, left) = await reviews.ChangesAsync(file.Id);
            Assert.Equal(1, Assert.Single(left).Changed);
            await room.LeaveAsync(c);
        }
        finally { Directory.Delete(folder, true); }
    }

    private static async Task ExpectAsync(int status, Func<Task> f)
    {
        try { await f(); }
        catch (ReviewService.ReviewException e) { Assert.Equal(status, e.Status); return; }
        throw new Exception($"Expected a {status}.");
    }

    private sealed class Outbox : INotificationOutbox
    {
        public List<(NotificationEvent Ev, List<string> To)> Sent { get; } = [];
        public void Enqueue(NotificationEvent ev, IReadOnlyList<User> recipients) => Sent.Add((ev, recipients.Select(u => u.UserName).ToList()));
    }

    [Fact]
    public async Task People_hear_about_reviews_and_versions_can_be_restored()
    {
        var folder = Path.Combine(Path.GetTempPath(), "atelier-hist-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        try
        {
            var dana = new User { UserName = "dana", FullName = "Dana", Role = Roles.Designer, Sites = "acme", Email = "dana@example.test" };
            var ann = new User { UserName = "ann", FullName = "Ann", Role = Roles.Approver };
            var bob = new User { UserName = "bob", FullName = "Bob", Role = Roles.Approver, Sites = "beta" };
            var vic = new User { UserName = "vic", FullName = "Vic", Role = Roles.Viewer };
            foreach (var u in new[] { dana, ann, bob, vic }) await store.SaveUserAsync(u);
            var file = new DesignFile { Name = "Brand" };
            await store.SaveFileAsync(file);
            var blank = Doc().ToJson();
            await store.SaveSnapshotAsync(file.Id, 0, blank);
            await store.SaveApprovedAsync(new ApprovedVersion { FileId = file.Id, Number = 0, Json = blank });
            var rooms = new RoomManager(store, NullLogger<RoomManager>.Instance);
            var approvals = new ApprovalStore(store, rooms);
            var outbox = new Outbox();
            var notes = new NotificationService(store, outbox);
            var reviews = new ReviewService(store, rooms, approvals, notes);
            var history = new HistoryService(store, rooms, approvals, notes);
            var room = await rooms.OpenAsync(file.Id);
            var c = new Conn(dana, new SiteGuard(dana, Names));
            await room.JoinAsync(c);
            await room.SubmitAsync(c, "b1", Ops("""
                [{"op":"create","node":{"id":"s1","type":"site","parent":"root","key":"a","siteKey":"acme"}},
                 {"op":"create","node":{"id":"p2","type":"page","parent":"root","key":"b","site":"acme","name":"Acme"}},
                 {"op":"create","node":{"id":"f1","type":"frame","parent":"p2","key":"V","name":"Hero","w":100}}]
                """));

            // A new review reaches the approvers who can decide it (not Bob: no access to Acme) and whoever was asked.
            var r = await reviews.CreateAsync(dana, file.Id, "Acme", "", null, [vic.Id]);
            Assert.Equal(["ann", "vic"], outbox.Sent.Last().To.OrderBy(x => x).ToList());
            Assert.Contains("Dana asked for a review", (await store.ListNotificationsAsync(ann.Id, 10)).Single().Title);
            await reviews.CommentAsync(vic, r.Id, "Nice");
            Assert.Equal(["dana"], outbox.Sent.Last().To);
            await reviews.ApproveAsync(ann, r.Id, "Good");
            Assert.Equal(["dana", "vic"], outbox.Sent.Last().To.OrderBy(x => x).ToList());
            Assert.Equal(NotificationService.Approved, (await store.ListNotificationsAsync(dana.Id, 10)).First().Kind);
            await store.MarkNotificationsReadAsync(dana.Id, null);
            Assert.True((await store.ListNotificationsAsync(dana.Id, 10)).All(n => n.ReadUtc != null));

            // Version 2: the hero gets wider and a page is added; then version 1 comes back, the draft too.
            await room.SubmitAsync(c, "b2", Ops("""
                [{"op":"set","id":"f1","props":{"w":900,"fill":{"color":"#f00"}}},
                 {"op":"create","node":{"id":"p3","type":"page","parent":"root","key":"c","site":"acme","name":"About"}},
                 {"op":"create","node":{"id":"f2","type":"frame","parent":"p3","key":"V"}}]
                """));
            var r2 = await reviews.CreateAsync(dana, file.Id, "Wider", "", null, null);
            await reviews.ApproveAsync(ann, r2.Id, null);
            var versions = await history.ListAsync(file.Id);
            Assert.Equal([2, 1, 0], versions.Select(v => v.Number).ToArray());
            Assert.Contains((await history.ChangesAsync(file.Id, 2)).Changes.Single().Items, i => i.Name == "About" && i.Change == "added");

            await ExpectAsync(403, () => history.RestoreAsync(dana, file.Id, 1, null, null, false));
            await ExpectAsync(403, () => history.RestoreAsync(bob, file.Id, 1, null, null, false));
            var restored = await history.RestoreAsync(ann, file.Id, 1, null, "Back to the first hero", resetDraft: true);
            Assert.Equal(3, restored.Number);
            Assert.Equal(1, restored.RestoredFrom);
            var approved = Document.FromJson((await approvals.GetAsync(file.Id)).Json);
            Assert.Equal(100, approved.Get("f1")!["w"]!.GetValue<int>());
            Assert.Null(approved.Get("p3"));
            // The draft follows, and people with the file open see it at once.
            var draft = Document.FromJson(await rooms.ReadJsonAsync(file.Id));
            Assert.Equal(100, draft.Get("f1")!["w"]!.GetValue<int>());
            Assert.Null(draft.Get("f1")!["fill"]);
            Assert.Null(draft.Get("p3"));
            Assert.Contains(c.Got, g => g.Contains("\"from\":\"server\""));
            Assert.Equal(NotificationService.Restored, outbox.Sent.Last().Ev.Kind);
            Assert.Empty((await reviews.ChangesAsync(file.Id)).Changes);
            await room.LeaveAsync(c);
        }
        finally { Directory.Delete(folder, true); }
    }
}
