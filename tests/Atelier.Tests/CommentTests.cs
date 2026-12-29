using Atelier.Core;
using Xunit;

namespace Atelier.Tests;

public class CommentTests
{
    private sealed class Outbox : INotificationOutbox
    {
        public List<(NotificationEvent Ev, List<string> To)> Sent { get; } = [];
        public void Enqueue(NotificationEvent ev, IReadOnlyList<User> recipients) => Sent.Add((ev, recipients.Select(u => u.UserName).ToList()));
    }

    private static async Task<int> StatusOf(Func<Task> f)
    {
        try { await f(); }
        catch (CommentException e) { return e.Status; }
        return 200;
    }

    [Fact]
    public async Task Everyone_who_sees_a_file_comments_and_mentions_reach_only_people_who_can_see_it()
    {
        var folder = Path.Combine(Path.GetTempPath(), "atelier-comments-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        try
        {
            var dee = new User { UserName = "dee", FullName = "Dee", Role = Roles.Designer };
            var vic = new User { UserName = "vic", FullName = "Vic", Role = Roles.Viewer };
            var sam = new User { UserName = "sam", FullName = "Sam", Role = Roles.Designer };
            var ada = new User { UserName = "ada", FullName = "Ada", Role = Roles.Admin };
            foreach (var u in new[] { dee, vic, sam, ada }) await store.SaveUserAsync(u);
            var project = new Project { Name = "Client Z", Private = true, MemberIds = [dee.Id, vic.Id], CreatedBy = dee.Id };
            await store.SaveProjectAsync(project);
            var file = new DesignFile { Name = "Z brand", ProjectId = project.Id };
            await store.SaveFileAsync(file);
            var outbox = new Outbox();
            var svc = new CommentService(store, new NotificationService(store, outbox));

            // A viewer comments; mentioning Sam (who can't see the file) is dropped.
            var t = await svc.CreateAsync(vic, file.Id, "p1", "f1", 12.3456, 8, "  Logo looks blurry @Dee  ", [dee.Id, sam.Id], default, 112.3456, 208);
            Assert.Equal(1, t.Number);
            Assert.Equal("Logo looks blurry @Dee", t.Messages[0].Text);
            Assert.Equal([dee.Id], t.Messages[0].Mentions);
            Assert.Equal(12.35, t.X);
            Assert.Equal((112.35, 208.0), (t.PageX, t.PageY));
            Assert.Equal(["dee"], outbox.Sent.Single().To);
            Assert.Equal(NotificationService.Mentioned, outbox.Sent.Single().Ev.Kind);
            Assert.True(outbox.Sent.Single().Ev.Private);
            Assert.Equal($"/files/{file.Id}?comment={t.Id}", (await store.ListNotificationsAsync(dee.Id, 5)).Single().Url);

            // Sam can't see the file, so he can't read or add comments.
            Assert.Equal(404, await StatusOf(() => svc.ListAsync(sam, file.Id)));
            Assert.Equal(404, await StatusOf(() => svc.CreateAsync(sam, file.Id, "p1", null, 0, 0, "Hi", null)));
            Assert.Equal(400, await StatusOf(() => svc.CreateAsync(dee, file.Id, "p1", null, 0, 0, "   ", null)));
            Assert.Equal(400, await StatusOf(() => svc.CreateAsync(dee, file.Id, "<bad id>", null, 0, 0, "Hi", null)));

            // Dee replies: Vic (in the thread) hears of it.
            t = await svc.ReplyAsync(dee, file.Id, t.Id, "Fixed in the draft", null);
            Assert.Equal(["vic"], outbox.Sent.Last().To);
            Assert.Equal(NotificationService.CanvasComment, outbox.Sent.Last().Ev.Kind);

            // Resolving, and a reply reopening it.
            t = await svc.ResolveAsync(vic, file.Id, t.Id, true);
            Assert.True(t.Resolved);
            Assert.Equal("Vic", t.ResolvedBy);
            t = await svc.ReplyAsync(vic, file.Id, t.Id, "Still blurry on retina", null);
            Assert.False(t.Resolved);

            // Deleting: your own messages; the first one only when nobody else has written (Admins can always).
            Assert.Equal(403, await StatusOf(() => svc.DeleteMessageAsync(dee, file.Id, t.Id, t.Messages[0].Id)));
            Assert.Equal(403, await StatusOf(() => svc.DeleteMessageAsync(vic, file.Id, t.Id, t.Messages[0].Id)));
            t = (await svc.DeleteMessageAsync(dee, file.Id, t.Id, t.Messages[1].Id))!;
            Assert.Equal(2, t.Messages.Count);
            var second = await svc.CreateAsync(dee, file.Id, "p1", null, 100, 100, "Spacing?", null);
            Assert.Equal(2, second.Number);
            second = await svc.MoveAsync(dee, file.Id, second.Id, "p2", "f9", 4, 5);
            Assert.Equal(("p2", "f9"), (second.PageId, second.NodeId));
            Assert.Null(await svc.DeleteMessageAsync(dee, file.Id, second.Id, second.Messages[0].Id));
            Assert.Null(await svc.DeleteMessageAsync(ada, file.Id, t.Id, t.Messages[0].Id));
            Assert.Empty(await svc.ListAsync(ada, file.Id));
        }
        finally { Directory.Delete(folder, true); }
    }
}
