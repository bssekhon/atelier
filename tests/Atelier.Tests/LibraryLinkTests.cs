using System.Text.Json.Nodes;
using Atelier.Core;
using Atelier.Server;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Atelier.Tests;

public class LibraryLinkTests
{
    private static JsonArray Ops(string json) => (JsonArray)JsonNode.Parse(json)!;

    private static Document SourceDoc(bool withCard = true)
    {
        var d = Document.CreateNew("Design system");
        d.Apply(Ops("""
            [{"op":"create","node":{"id":"col","type":"collection","parent":"root","key":"a","name":"Brand","modeList":[{"id":"m1","name":"Light"}]}},
             {"op":"create","node":{"id":"v-ink","type":"variable","parent":"col","key":"a","name":"ink","kind":"color","values":{"m1":"#112233"}}},
             {"op":"create","node":{"id":"btn","type":"component","parent":"page-1","key":"a","name":"Button","x":500,"y":300,"w":120,"h":40,"figmaId":"1:2"}},
             {"op":"create","node":{"id":"btn-label","type":"text","parent":"btn","key":"a","name":"Label","text":"Label text","vars":{"fill":"v-ink"}}},
             {"op":"create","node":{"id":"btn-icon","type":"image","parent":"btn","key":"b","name":"Icon","assetId":"ASSET"}}]
            """));
        if (withCard)
            d.Apply(Ops("""
                [{"op":"create","node":{"id":"card","type":"component","parent":"page-1","key":"b","name":"Card","x":500,"y":500,"w":300,"h":200,"modes":{"col":"m1"}}},
                 {"op":"create","node":{"id":"card-cta","type":"instance","parent":"card","key":"a","name":"CTA","componentId":"btn","overrides":{"btn-label":{"text":"Buy"}}}}]
                """));
        return d;
    }

    [Fact]
    public async Task Files_use_another_files_approved_components_as_a_read_only_copy_and_update_it_on_request()
    {
        var folder = Path.Combine(Path.GetTempPath(), "atelier-libs-" + Guid.NewGuid().ToString("N"));
        var store = new FileStore(folder);
        await store.InitializeAsync();
        try
        {
            var dee = new User { UserName = "dee", FullName = "Dee", Role = Roles.Designer };
            var siteOnly = new User { UserName = "sid", FullName = "Sid", Role = Roles.Designer, Sites = "acme" };
            foreach (var u in new[] { dee, siteOnly }) await store.SaveUserAsync(u);
            var rooms = new RoomManager(store, NullLogger<RoomManager>.Instance);
            var approvals = new ApprovalStore(store, rooms);
            var svc = new LibraryLinkService(store, rooms, approvals, NullLogger<LibraryLinkService>.Instance);

            var ds = new DesignFile { Name = "Design system" };
            var site = new DesignFile { Name = "Marketing site" };
            foreach (var f in new[] { ds, site }) await store.SaveFileAsync(f);
            var icon = new Asset { FileId = ds.Id, Data = [1, 2, 3] };
            await store.SaveAssetAsync(icon);
            var src = SourceDoc().ToJson().Replace("ASSET", icon.Id.ToString());
            await store.SaveSnapshotAsync(ds.Id, 0, Document.CreateNew("Design system").ToJson());
            await store.SaveApprovedAsync(new ApprovedVersion { FileId = ds.Id, Number = 4, Json = src });
            await store.SaveSnapshotAsync(site.Id, 0, Document.CreateNew("Marketing site").ToJson());
            await store.SaveApprovedAsync(new ApprovedVersion { FileId = site.Id, Number = 0, Json = Document.CreateNew("Marketing site").ToJson() });

            Assert.Equal([ds.Id], (await svc.SourcesAsync(dee, site.Id)).Select(s => s.Id));
            await Assert.ThrowsAsync<ApiException>(() => svc.LinkAsync(siteOnly, site.Id, ds.Id));   // no access to the shared design system
            await Assert.ThrowsAsync<ApiException>(() => svc.LinkAsync(dee, site.Id, site.Id));

            var r = await svc.LinkAsync(dee, site.Id, ds.Id);
            Assert.Equal(2, r.Components);
            Assert.Equal(1, r.Images);
            var doc = Document.FromJson(await rooms.ReadJsonAsync(site.Id));
            string L(string id) => LinkedLibraries.LocalId(ds.Id, id);
            var page = doc.Get(LinkedLibraries.PageId(ds.Id))!;
            Assert.Equal("Library: Design system", page["name"]!.ToString());
            Assert.Equal(4, page["library"]!["version"]!.GetValue<int>());
            // References point at the copies: variables, components, override paths, modes, pictures (copied into this file).
            Assert.Equal(L("v-ink"), doc.Get(L("btn-label"))!["vars"]!["fill"]!.ToString());
            Assert.Equal(L("btn"), doc.Get(L("card-cta"))!["componentId"]!.ToString());
            Assert.Equal("Buy", doc.Get(L("card-cta"))!["overrides"]![L("btn-label")]!["text"]!.ToString());
            Assert.Equal("m1", doc.Get(L("card"))!["modes"]![L("col")]!.ToString());
            var copiedAsset = doc.Get(L("btn-icon"))!["assetId"]!.ToString();
            Assert.NotEqual(icon.Id.ToString(), copiedAsset);
            Assert.Equal(site.Id, (await store.GetAssetAsync(Guid.Parse(copiedAsset)))!.FileId);
            Assert.Null(doc.Get(L("btn"))!["figmaId"]);
            Assert.Equal(0, doc.Get(L("btn"))!["x"]!.GetValue<double>());     // laid out from the page's top left
            Assert.Equal(200, doc.Get(L("card"))!["y"]!.GetValue<double>());
            Assert.Equal(ds.Id.ToString(), LinkedLibraries.SourceOf(doc, L("btn-label")));
            Assert.Equal(ds.Id.ToString(), LinkedLibraries.SourceOf(doc, L("v-ink")));
            Assert.Null(LinkedLibraries.SourceOf(doc, "page-1"));

            // People can't change the copies, or pass their own nodes off as a library's.
            var guard = new Guards(new SiteGuard(dee, new Dictionary<string, string>()), new LibraryGuard());
            var e = Assert.Throws<DocumentException>(() => doc.Apply(Ops($$$"""[{"op":"set","id":"{{{L("btn-label")}}}","props":{"text":"Hacked"}}]"""), guard));
            Assert.Contains("Design system", e.Message);
            Assert.Throws<DocumentException>(() => doc.Apply(Ops($$$"""[{"op":"create","node":{"id":"x1","type":"rect","parent":"{{{L("btn")}}}","key":"z"}}]"""), guard));
            Assert.Throws<DocumentException>(() => doc.Apply(Ops($$$"""[{"op":"delete","id":"{{{LinkedLibraries.PageId(ds.Id)}}}"}]"""), guard));
            Assert.Throws<DocumentException>(() => doc.Apply(Ops("""[{"op":"create","node":{"id":"fake","type":"page","parent":"root","key":"zz","library":{"fileId":"x"}}}]"""), guard));
            // …but use them: an instance of the library's button on the file's own page.
            doc.Apply(Ops($$$"""[{"op":"create","node":{"id":"hero-btn","type":"instance","parent":"page-1","key":"b","componentId":"{{{L("btn")}}}"}}]"""), guard);
            await rooms.ApplyAsServerAsync(site.Id, [Ops($$$"""[{"op":"create","node":{"id":"hero-btn","type":"instance","parent":"page-1","key":"b","componentId":"{{{L("btn")}}}"}}]""")], "Dee");

            var listed = (await svc.ListAsync(dee, site.Id)).Single();
            Assert.Equal((4, 4), (listed.Version, listed.Latest!.Value));

            // A newer approved version: the button's label changed and the card is gone. The update follows; the button stays (it's used).
            await store.SaveApprovedAsync(new ApprovedVersion { FileId = ds.Id, Number = 5, Json = SourceDoc(withCard: false).ToJson().Replace("ASSET", icon.Id.ToString()).Replace("Label text", "Label text!") });
            Assert.Equal(5, (await svc.ListAsync(dee, site.Id)).Single().Latest);
            var upd = await svc.LinkAsync(dee, site.Id, ds.Id);
            Assert.Equal(0, upd.Images);   // the picture is reused
            doc = Document.FromJson(await rooms.ReadJsonAsync(site.Id));
            Assert.Null(doc.Get(L("card")));
            Assert.Equal("Label text!", doc.Get(L("btn-label"))!["text"]!.ToString());
            Assert.Equal(5, (await svc.ListAsync(dee, site.Id)).Single().Version);

            // It can't be taken out while the file uses it; after the instance goes, it can.
            await Assert.ThrowsAsync<ApiException>(() => svc.UnlinkAsync(dee, site.Id, ds.Id));
            await rooms.ApplyAsServerAsync(site.Id, [Ops("""[{"op":"delete","id":"hero-btn"}]""")], "Dee");
            await svc.UnlinkAsync(dee, site.Id, ds.Id);
            doc = Document.FromJson(await rooms.ReadJsonAsync(site.Id));
            Assert.Empty(LinkedLibraries.Pages(doc));
            Assert.DoesNotContain(doc.Nodes.Values, n => n["id"]!.ToString().StartsWith("lb"));
        }
        finally { Directory.Delete(folder, true); }
    }
}
