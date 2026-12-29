using System.Text.Json.Nodes;
using Atelier.Core;
using Atelier.Server;
using Xunit;

namespace Atelier.Tests;

public class ProjectTests
{
    private sealed class Outbox : INotificationOutbox
    {
        public List<(NotificationEvent Ev, List<string> To)> Sent { get; } = [];
        public void Enqueue(NotificationEvent ev, IReadOnlyList<User> recipients) => Sent.Add((ev, recipients.Select(u => u.UserName).ToList()));
    }

    private static async Task<int> StatusOf(Func<Task> f)
    {
        try { await f(); }
        catch (ApiException e) { return e.Status; }
        return 200;
    }

    [Fact]
    public async Task Private_projects_hide_their_files_from_everyone_but_members_and_admins()
    {
        var folder = Path.Combine(Path.GetTempPath(), "atelier-proj-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        try
        {
            var dee = new User { UserName = "dee", FullName = "Dee", Role = Roles.Designer };
            var sam = new User { UserName = "sam", FullName = "Sam", Role = Roles.Designer };
            var ada = new User { UserName = "ada", FullName = "Ada", Role = Roles.Admin };
            var vic = new User { UserName = "vic", FullName = "Vic", Role = Roles.Viewer };
            foreach (var u in new[] { dee, sam, ada, vic }) await store.SaveUserAsync(u);
            var svc = new ProjectService(store);

            // Viewers don't make projects; whoever makes a private one is in it.
            Assert.Equal(403, await StatusOf(() => svc.CreateAsync(vic, "X", null, false, null)));
            Assert.Equal(400, await StatusOf(() => svc.CreateAsync(dee, "  ", null, false, null)));
            var open = await svc.CreateAsync(sam, "Marketing site", "", false, null);
            var secret = await svc.CreateAsync(dee, "Client Z", "Under NDA", true, [vic.Id, Guid.NewGuid()]);
            Assert.Equal([dee.Id, vic.Id], secret.MemberIds);

            var loose = new DesignFile { Name = "Scratch" };
            var inOpen = new DesignFile { Name = "Home", ProjectId = open.Id };
            var inSecret = new DesignFile { Name = "Z brand", ProjectId = secret.Id };
            foreach (var f in new[] { loose, inOpen, inSecret }) await store.SaveFileAsync(f);

            async Task<List<string>> Sees(User u) => (await FileVisibility.VisibleAsync(store, u)).Select(f => f.Name).OrderBy(n => n).ToList();
            Assert.Equal(["Home", "Scratch", "Z brand"], await Sees(dee));
            Assert.Equal(["Home", "Scratch"], await Sees(sam));
            Assert.Equal(["Home", "Scratch", "Z brand"], await Sees(ada));
            Assert.Equal(["Home", "Scratch", "Z brand"], await Sees(vic));   // a member, though a viewer
            Assert.False(await FileVisibility.CanSeeAsync(store, sam, inSecret.Id));
            Assert.False(await FileVisibility.CanSeeAsync(store, sam, Guid.NewGuid()));

            // Sam can't find the private project, so he can't move files into it or put new ones there.
            Assert.Equal(404, await StatusOf(() => svc.TargetAsync(sam, secret.Id)));
            Assert.Equal(404, await StatusOf(() => svc.MoveAsync(sam, loose.Id, secret.Id)));
            // Only Admins and whoever made it change or delete it.
            Assert.Equal(403, await StatusOf(() => svc.UpdateAsync(dee, open.Id, "Renamed", null, null, null)));
            Assert.Equal("Renamed", (await svc.UpdateAsync(ada, open.Id, "Renamed", null, null, null)).Name);
            // Dee stays a member when she changes the member list (she'd lose her own project otherwise).
            Assert.Equal([dee.Id], (await svc.UpdateAsync(dee, secret.Id, null, null, null, [])).MemberIds);
            Assert.Equal(["Home", "Scratch"], await Sees(vic));

            await svc.MoveAsync(dee, loose.Id, secret.Id);
            Assert.Equal(secret.Id, (await store.GetFileAsync(loose.Id))!.ProjectId);
            Assert.Equal(["Home"], await Sees(sam));

            // Deleting a project keeps its files, in no project.
            Assert.Equal(403, await StatusOf(() => svc.DeleteAsync(vic, open.Id)));
            await svc.DeleteAsync(dee, secret.Id);
            Assert.Null((await store.GetFileAsync(inSecret.Id))!.ProjectId);
            Assert.Equal(["Home", "Scratch", "Z brand"], await Sees(sam));
            Assert.Single(await store.ListProjectsAsync());
        }
        finally { Directory.Delete(folder, true); }
    }

    [Fact]
    public async Task Programs_and_notifications_respect_private_projects()
    {
        var folder = Path.Combine(Path.GetTempPath(), "atelier-proj-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        try
        {
            var dee = new User { UserName = "dee", FullName = "Dee", Role = Roles.Designer };
            var sam = new User { UserName = "sam", FullName = "Sam", Role = Roles.Designer };
            var ann = new User { UserName = "ann", FullName = "Ann", Role = Roles.Approver };
            foreach (var u in new[] { dee, sam, ann }) await store.SaveUserAsync(u);
            var secret = await new ProjectService(store).CreateAsync(dee, "Client Z", "", true, [ann.Id]);
            var file = new DesignFile { Name = "Z brand", ProjectId = secret.Id };
            await store.SaveFileAsync(file);
            var asset = new Asset { FileId = file.Id, ContentType = "image/png", Data = [1, 2, 3] };
            await store.SaveAssetAsync(asset);
            await store.SaveLibraryAsync(new PublishedLibrary { FileId = file.Id, Version = 1, Json = $$"""{"format":1,"components":[],"tokens":{},"preview":"{{asset.Id}}"}""" });

            var mcp = new AtelierMcpServer(store);
            async Task<JsonObject> Call(User u, string tool, object args)
            {
                var msg = JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(new { jsonrpc = "2.0", id = 1, method = "tools/call", @params = new { name = tool, arguments = args } }));
                return (JsonObject)(await mcp.HandleAsync(msg, u, default))!["result"]!;
            }
            Assert.Single((await Call(ann, "list_files", new { }))["structuredContent"]!["files"]!.AsArray());
            Assert.Equal("Client Z", (await Call(ann, "list_files", new { }))["structuredContent"]!["files"]![0]!["project"]!["name"]!.ToString());
            Assert.Empty((await Call(sam, "list_files", new { }))["structuredContent"]!["files"]!.AsArray());
            Assert.True((await Call(sam, "get_library", new { fileId = file.Id.ToString() }))["isError"]!.GetValue<bool>());
            Assert.False((await Call(ann, "get_library", new { fileId = file.Id.ToString() }))["isError"]!.GetValue<bool>());
            Assert.True((await Call(sam, "get_asset", new { assetId = asset.Id.ToString() }))["isError"]!.GetValue<bool>());

            // Only people who see the file hear about it, and shared channels (webhooks) are told it's private.
            var outbox = new Outbox();
            var notes = new NotificationService(store, outbox);
            await notes.RestoredAsync(file.Id, new ApprovedVersion { FileId = file.Id, Number = 3, RestoredFrom = 1 }, dee);
            Assert.Equal(["ann"], outbox.Sent.Last().To);
            Assert.True(outbox.Sent.Last().Ev.Private);
            Assert.Empty(await store.ListNotificationsAsync(sam.Id, 10));

            var loose = new DesignFile { Name = "Open" };
            await store.SaveFileAsync(loose);
            await notes.RestoredAsync(loose.Id, new ApprovedVersion { FileId = loose.Id, Number = 2, RestoredFrom = 1 }, dee);
            Assert.Equal(["ann", "sam"], outbox.Sent.Last().To.OrderBy(x => x).ToList());
            Assert.False(outbox.Sent.Last().Ev.Private);
        }
        finally { Directory.Delete(folder, true); }
    }
}
