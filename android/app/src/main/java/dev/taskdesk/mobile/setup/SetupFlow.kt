package dev.taskdesk.mobile.setup

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/**
 * The first-time setup as data: Android's copy of web/setupflow.ts (rule setup-parity, docs/phone-setup.md). Every
 * screen of the one wizard (the same ids as the web: where, host, host-key, …), its phase, title and main button, when
 * it shows and the edges to the next screen; Back is a history of the screens shown. SetupFlowTest replays every path
 * of web/setupflow.cases.json against it. Change web/setupflow.ts first, then this file and the iPhone's SetupFlow.swift.
 */
object SetupFlow {
    /** After the last screen: the setup chat. */
    const val END = "chat"

    /** What is true for this person and this window (web `Ctx`). */
    data class Ctx(
        val app: Boolean,
        val onServer: Boolean,
        val canLocal: Boolean,
        val computer: Boolean,
        val mac: Boolean,
        val bring: Boolean,
        val keys: Boolean,
    )

    /** The phone apps before they have a server: the server phase as in the desktop app, nothing of this computer. */
    val PHONE = Ctx(app = true, onServer = false, canLocal = false, computer = false, mac = false, bring = false, keys = false)

    /** The person's answers (web `Answers`); null: not answered. */
    data class Answers(
        val where: String? = null,
        val ownServer: String? = null,
        val host: String? = null,
        val byHand: Boolean? = null,
        val other: String? = null,
        val useKey: Boolean? = null,
        val dev: Boolean? = null,
        val computerUse: Boolean? = null,
    ) {
        /** These answers with the patch's given ones on top (web `{ ...a, ...patch }`). */
        fun with(p: Answers) = Answers(
            where = p.where ?: where, ownServer = p.ownServer ?: ownServer, host = p.host ?: host, byHand = p.byHand ?: byHand, other = p.other ?: other,
            useKey = p.useKey ?: useKey, dev = p.dev ?: dev, computerUse = p.computerUse ?: computerUse,
        )
    }

    class Edge(val to: String, val whenOk: ((Ctx, Answers) -> Boolean)? = null, val commit: Boolean = false, val connect: Boolean = false)

    class Screen(
        val id: String,
        val code: String,
        val phase: String,
        val title: String,
        val primary: String,
        val optional: Boolean = false,
        val shown: ((Ctx, Answers) -> Boolean)? = null,
        val next: List<Edge>,
    )

    /** The hosting companies Taskdesk rents a server at with the person's API key, S2's list. */
    val RENT = listOf("hetzner", "digitalocean", "vultr", "linode")
    /** Hostinger: Taskdesk sets up a VPS bought there with its API key (a link on its S7). */
    val KEY_SETUP = listOf("hostinger")

    /** A time zone in Europe (any Europe zone, and the Atlantic islands that belong to European countries). */
    fun inEurope(tz: String?): Boolean =
        Regex("^Europe/").containsMatchIn(tz.orEmpty()) || Regex("^Atlantic/(Canary|Madeira|Azores|Faroe|Reykjavik)$").matches(tz.orEmpty())

    /** S2's recommended hosting company for a time zone: Hetzner in Europe, DigitalOcean everywhere else. */
    fun recommendedHost(tz: String?): String = if (inEurope(tz)) "hetzner" else "digitalocean"

    private val noServer: (Ctx, Answers) -> Boolean = { c, _ -> c.app && !c.onServer }

    val SCREENS: List<Screen> = listOf(
        Screen("where", "S1", "server", "Your agents need a computer that never sleeps", "Continue", shown = noServer, next = listOf(
            Edge("host", { _, a -> (a.where ?: "rent") == "rent" }),
            Edge("own-server", { _, a -> a.where == "existing" }),
            Edge("practice", { c, a -> a.where == "local" && c.canLocal }),
        )),
        Screen("own-server", "S2b", "server", "Is Taskdesk already on your server?", "Continue", shown = noServer, next = listOf(
            Edge("command", { _, a -> (a.ownServer ?: "install") == "install" }),
            Edge("invite", { _, a -> a.ownServer == "invite" }),
        )),
        Screen("host", "S2", "server", "Which hosting company should run your server?", "Continue", shown = noServer, next = listOf(
            Edge("host-key", { _, a -> a.host != "other" }),
            Edge("host-other"),
        )),
        Screen("host-key", "S3", "server", "Connect your {company} account", "Continue", shown = noServer, next = listOf(
            Edge("host-plan", { _, a -> a.byHand != true }),
            Edge("manual"),
        )),
        Screen("host-plan", "S4", "server", "Choose your server", "Rent server for {price}/month", shown = noServer, next = listOf(
            Edge("progress", commit = true),
        )),
        Screen("host-other", "S6", "server", "Which hosting company?", "Continue", shown = noServer, next = listOf(
            Edge("manual", { _, a -> a.other != "agent" }),
            Edge("agent"),
        )),
        Screen("manual", "S7", "server", "Create your server at {company}", "I created the server", shown = noServer, next = listOf(
            Edge("progress", { _, a -> a.useKey != true }),
            Edge("host-key"),
        )),
        Screen("command", "S8", "server", "Run one command on your server", "I ran the command", shown = noServer, next = listOf(Edge("progress"))),
        Screen("agent", "S9", "server", "Let your coding agent set it up", "I started my agent", shown = noServer, next = listOf(Edge("progress"))),
        Screen("progress", "S5", "server", "Setting up your server", "Connect to my server", shown = noServer, next = listOf(
            Edge("practice", commit = true, connect = true),
        )),
        Screen("invite", "J1", "server", "Connect to your server", "Connect", shown = noServer, next = listOf(
            Edge("practice", commit = true, connect = true),
        )),
        Screen("practice", "P0", "you", "Try the keys in the demo", "Next", optional = true, shown = { c, _ -> c.keys }, next = listOf(Edge("hello"))),
        Screen("hello", "P1", "you", "What should your agents call you?", "Continue", next = listOf(Edge("model"))),
        Screen("model", "P2", "ai", "Connect your AI account", "Sign in with Claude", optional = true, next = listOf(Edge("github"))),
        Screen("github", "P3", "extras", "Connect GitHub", "Continue", optional = true, shown = { _, a -> a.dev == true }, next = listOf(Edge("bring"))),
        Screen("bring", "P4", "extras", "Bring your work from this computer", "Bring it over", optional = true, shown = { c, _ -> c.bring }, next = listOf(Edge("computer"))),
        Screen("computer", "P5", "extras", "Let agents use apps on this computer?", "Continue", shown = { c, _ -> c.computer }, next = listOf(Edge("access"))),
        Screen("access", "P6", "extras", "Allow two macOS permissions", "Continue", optional = true,
            shown = { c, a -> c.mac && c.computer && !c.onServer && a.computerUse != false }, next = listOf(Edge("intro"))),
        Screen("intro", "P7", "start", "Now let’s make Taskdesk yours", "Start setup with my agent", next = listOf(Edge(END))),
    )

    data class Phase(val id: String, val label: String)

    val PHASES = listOf(Phase("server", "Server"), Phase("you", "You"), Phase("ai", "AI account"), Phase("extras", "Extras"), Phase("start", "Start"))

    private val BY_ID = SCREENS.associateBy { it.id }
    fun screen(id: String): Screen = BY_ID.getValue(id)
    fun isScreen(id: String?): Boolean = id != null && id in BY_ID
    fun isShown(id: String, c: Ctx, a: Answers): Boolean = screen(id).shown?.invoke(c, a) ?: true

    /** Where the wizard is: the screen shown, the screens shown before it (Back pops them) and the answers so far. */
    data class Flow(val at: String, val history: List<String>, val answers: Answers)

    /** A step forward: the new flow, whether it left for the server (`connect`) and whether Back cannot undo it. */
    data class Step(val flow: Flow, val connect: Boolean, val commit: Boolean)

    /** The edge a screen goes along with these answers (null: none fits). */
    fun edgeOf(id: String, c: Ctx, a: Answers): Edge? = screen(id).next.firstOrNull { it.whenOk == null || it.whenOk.invoke(c, a) }

    /** The first screen shown from `from` on (itself when it is shown, else along its first edge). */
    private fun firstShown(from: String, c: Ctx, a: Answers): String {
        var at = from
        var n = 0
        while (at != END && !isShown(at, c, a)) {
            check(n++ <= SCREENS.size) { "setupflow: no shown screen after $from" }
            at = edgeOf(at, c, a)?.to ?: END
        }
        return at
    }

    /** The wizard's start: `at` when it is a screen shown here, else S1 (an app without a server) or the practice. */
    fun begin(c: Ctx, at: String? = null, answers: Answers = Answers(), seed: List<String> = emptyList()): Flow {
        if (at != null && isScreen(at) && isShown(at, c, answers)) return Flow(at, seed.filter { isShown(it, c, answers) }, answers)
        val first = if (!c.onServer && c.app) "where" else "practice"
        return Flow(firstShown(first, c, answers), emptyList(), answers)
    }

    /** On to the next screen: this screen's answers first, then its edge. */
    fun forward(f: Flow, c: Ctx, patch: Answers = Answers()): Step {
        val answers = f.answers.with(patch)
        if (f.at == END) return Step(f.copy(answers = answers), connect = false, commit = false)
        val e = edgeOf(f.at, c, answers) ?: return Step(f.copy(answers = answers), connect = false, commit = false)
        val after = if (e.connect) c.copy(onServer = true) else c
        val to = firstShown(e.to, after, answers)
        val history = if (e.commit) emptyList() else f.history + f.at
        return Step(Flow(to, history, answers), e.connect, e.commit)
    }

    /** Straight to a screen (a setup that runs already, a pasted invite link, Start over with `commit`). */
    fun jump(f: Flow, to: String, commit: Boolean = false): Flow {
        if (f.at == to) return f
        return f.copy(at = to, history = if (commit || f.at == END) emptyList() else f.history + f.at)
    }

    /** Back: exactly the screen shown before, with every answer kept. */
    fun back(f: Flow): Flow = if (f.history.isEmpty()) f else f.copy(at = f.history.last(), history = f.history.dropLast(1))

    fun canBack(f: Flow): Boolean = f.history.isNotEmpty()

    /** The hosting company of the screen shown: whose account S3/S4 use and whose steps S7 shows. */
    fun company(f: Flow): String? {
        val trail = f.history + f.at
        for (i in trail.indices.reversed()) {
            val s = trail[i]
            val from = trail.getOrNull(i - 1)
            if (s == "host-key") return if (from == "manual") f.answers.other else f.answers.host
            if (s == "manual") return if (from == "host-key") (if (trail.getOrNull(i - 2) == "manual") f.answers.other else f.answers.host) else f.answers.other
        }
        return f.answers.host
    }

    /** The phases the bar shows, in order (the server phase only in an app that sets servers up). */
    fun phasesOf(c: Ctx, a: Answers): List<Phase> {
        val onlyHere = !c.onServer && a.where == "local"
        return PHASES.filter { p ->
            when (p.id) {
                "server" -> c.app
                "extras" -> SCREENS.any { it.phase == "extras" && isShown(it.id, c, a.copy(computerUse = a.computerUse ?: true)) }
                else -> true
            }
        }.map { if (it.id == "server" && onlyHere) it.copy(label = "This computer") else it } // i18n-ignore: translated where it shows
    }

    data class PhaseState(val id: String, val label: String, val state: String)

    /** Each phase of the bar: done, now, or still to come. On a server the server phase is done. */
    fun phaseStates(f: Flow, c: Ctx): List<PhaseState> {
        val list = phasesOf(c, f.answers)
        val at = if (f.at == END) list.size else list.indexOfFirst { it.id == screen(f.at).phase }
        return list.mapIndexed { i, p ->
            PhaseState(p.id, p.label, if ((p.id == "server" && c.onServer) || i < at) "done" else if (i == at) "now" else "todo")
        }
    }

    // The flow survives a configuration change or the app being put away (rememberSaveable keeps this text).
    fun encode(f: Flow): String = buildJsonObject {
        put("at", f.at)
        put("history", JsonArray(f.history.map { JsonPrimitive(it) }))
        put("answers", buildJsonObject {
            f.answers.where?.let { put("where", it) }
            f.answers.ownServer?.let { put("ownServer", it) }
            f.answers.host?.let { put("host", it) }
            f.answers.byHand?.let { put("byHand", it) }
            f.answers.other?.let { put("other", it) }
            f.answers.useKey?.let { put("useKey", it) }
            f.answers.dev?.let { put("dev", it) }
            f.answers.computerUse?.let { put("computerUse", it) }
        })
    }.toString()

    fun decode(raw: String?): Flow? {
        if (raw.isNullOrEmpty()) return null
        val o = runCatching { Json.parseToJsonElement(raw) as? JsonObject }.getOrNull() ?: return null
        val at = (o["at"] as? JsonPrimitive)?.contentOrNull
        if (!isScreen(at) && at != END) return null
        val history = (o["history"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.filter { isScreen(it) }
        return Flow(at!!, history, answersOf(o["answers"] as? JsonObject))
    }

    /** Answers from JSON (the cases file, a saved flow). */
    fun answersOf(o: JsonObject?): Answers {
        if (o == null) return Answers()
        fun s(k: String) = (o[k] as? JsonPrimitive)?.contentOrNull
        fun b(k: String) = (o[k] as? JsonPrimitive)?.booleanOrNull
        return Answers(where = s("where"), ownServer = s("ownServer"), host = s("host"), byHand = b("byHand"), other = s("other"), useKey = b("useKey"), dev = b("dev"), computerUse = b("computerUse"))
    }
}
