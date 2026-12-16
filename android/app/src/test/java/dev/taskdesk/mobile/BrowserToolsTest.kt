package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BrowserToolsTest {
    @Test fun previewAddressParsing() {
        assertNull(previewAddress(""))
        assertNull(previewAddress("   "))
        assertEquals("taskdesk://netshare/abc123", previewAddress("taskdesk://netshare/abc123"))
        assertEquals("/local-browser/task1/index.html", previewAddress("/local-browser/task1/index.html"))
        assertEquals("/preview/abc/index.html", previewAddress("/preview/abc/index.html"))
        assertNull(previewAddress("/etc/passwd"))
        assertNull(previewAddress("~/secret"))
        assertNull(previewAddress("javascript:alert(1)"))
        assertNull(previewAddress("file:///tmp/a.html"))
        assertNull(previewAddress("https://user:pass@example.com/"))
        assertEquals("https://example.com/page", previewAddress("https://example.com/page"))
        assertEquals("https://example.com/docs?q=1", previewAddress("example.com/docs?q=1"))
        assertEquals("https://www.google.com/search?q=hello+world", previewAddress("hello world"))
    }

    @Test fun pickRectCropAndBetween() {
        val box = PickRect.between(Pt(90f, 80f), Pt(10f, 20f))
        assertEquals(PickRect(10f, 20f, 80f, 60f), box)

        val cropped = PickRect(0.25f, 0.5f, 0.5f, 0.25f).crop(400, 800)
        assertEquals(PickRect(100f, 400f, 200f, 200f), cropped)

        assertNull(PickRect(2f, 2f, 0.2f, 0.2f).crop(400, 800))
        assertNull(PickRect(0.1f, 0.1f, 0f, 0.2f).crop(400, 800))
    }

    @Test fun browserDraftMessage() {
        val pick = BrowserPick("button\nprimary", "#go", PickRect(0f, 0f, 1f, 1f), "https://example.com", "Header · at App.tsx:10")
        val withImage = BrowserDraft("https://example.com", byteArrayOf(1, 2, 3), pick).message("Make it blue", "/tmp/shot.png")
        assertTrue(withImage.startsWith("Make it blue\n\n${Picks.HEAD}\n- [image #1]: button primary\n  selector: #go\n  page: https://example.com\n  react: Header · at App.tsx:10"))
        assertTrue(withImage.contains("/tmp/shot.png (image #1)"))

        val (body, picks) = Picks.split(Attachments.split(withImage).first)
        assertEquals("Make it blue", body)
        assertEquals(1, picks.size)
        assertEquals(1, picks[0].n)
        assertEquals("#go", picks[0].selector)

        val noImage = BrowserDraft("https://example.com", null, pick).message("Fix padding", null)
        assertTrue(noImage.contains("- element: button primary"))
        assertFalse(noImage.contains("Attached files"))

        val areaShot = BrowserDraft("https://example.com", byteArrayOf(9), null).message("Check layout", "/tmp/area.png")
        assertTrue(areaShot.contains("Screenshot of https://example.com"))
        assertTrue(areaShot.contains("/tmp/area.png (image #1)"))
    }

    @Test fun liveParsesBrowserToolMessages() {
        val suggest = (Live.parse("""{"t":"suggest","id":7,"list":[{"url":"https://a.test","title":"A"}]}""") as LiveMsg.Tools).payload
        assertEquals("suggest", suggest.t)
        assertEquals("7", suggest.id)
        assertEquals(1, suggest.list.size)
        assertEquals("https://a.test", suggest.list[0].url)

        val downloads = (Live.parse("""{"t":"downloads","list":[{"id":"d1","task":"t1","name":"report.pdf","url":"https://a.test/r","state":"done","path":"/tmp/report.pdf"}]}""") as LiveMsg.Tools).payload
        assertEquals("d1", downloads.list.single().id)
        assertEquals("/tmp/report.pdf", downloads.list.single().path)

        val pins = (Live.parse("""{"t":"pins","list":[{"id":3,"task":"t1","url":"https://a.test#top","note":"Align","n":1}]}""") as LiveMsg.Tools).payload
        assertEquals("3", pins.list.single().id)
        assertEquals(1, pins.list.single().n)

        val steps = (Live.parse("""{"t":"steps","steps":[{"id":1,"task":"t1","tool":"browser_click","url":"https://a.test","thumb":"AAA="}]}""") as LiveMsg.Tools).payload
        assertEquals("browser_click", steps.steps.single().tool)
        assertEquals("AAA=", steps.steps.single().thumb)

        val step = (Live.parse("""{"t":"step","step":{"id":2,"task":"t1","tool":"browser_navigate","url":"https://b.test"}}""") as LiveMsg.Tools).payload
        assertEquals("browser_navigate", step.step?.tool)
        assertNull(step.step?.thumb)

        val file = (Live.parse("""{"t":"file","id":"d1","name":"note.txt","data":"aGVsbG8="}""") as LiveMsg.Tools).payload
        assertEquals("note.txt", file.name)
        assertEquals("aGVsbG8=", file.data)

        val picked = (Live.parse("""{"t":"picked","info":{"name":"a","selector":"#x","url":"https://a.test","rect":{"x":10,"y":20,"w":30,"h":40}},"shot":"AQID"}""") as LiveMsg.Tools).payload
        assertEquals("#x", picked.info?.selector)
        assertEquals("AQID", picked.shot)

        val shot = (Live.parse("""{"t":"shot","data":"AQID"}""") as LiveMsg.Tools).payload
        assertNull(shot.info)
        assertNotNull(shot.data)
    }
}
