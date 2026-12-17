package dev.taskdesk.mobile.setup

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.ApiException
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.ui.LocalPalette
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import dev.taskdesk.mobile.ui.SkeletonRows
import dev.taskdesk.mobile.ui.ShimmerText

/** The server's welcome tour from the phone (GET/POST /api/onboarding, server/routes/setup.ts). */
object Onboarding {
    /** The tour steps the phone registers: P1 answers hello and use, then P2 model, P3 github, P7 intro (rule setup-parity). */
    val STEPS = listOf("hello", "use", "model", "github", "intro")

    fun parse(text: String): JsonObject = Json.parseToJsonElement(text) as JsonObject

    /** The tour is not finished yet: the phone shows it once per launch after the pairing. */
    suspend fun unfinished(api: Api): Boolean = !parse(api.call("/api/onboarding")).bool("finished")

    /** The developer view as it is now: the person's own switch, else on once a task ran in a git folder (the web's
     *  features.ts, FeatureSwitch on Settings › App). */
    suspend fun developerOn(api: Api): Boolean {
        val s = parse(api.call("/api/settings/personal"))
        val own = ((s["features"] as? JsonObject)?.get("developer") as? JsonPrimitive)?.content
        return if (own == "true" || own == "false") own == "true" else (s["gitSeen"] as? JsonPrimitive)?.content == "true"
    }

    /** The wizard's screen for a tour step (`use` is part of P1, `hello`). */
    fun screenOf(step: String?): String? = when {
        step == "use" -> "hello"
        SetupFlow.isScreen(step) -> step
        else -> null
    }
}

/** P2's four choices (web/TourModel.tsx CHOICES). OpenRouter's "a model on this computer" is the server's here. */
private class ModelChoice(val id: String, val label: String, val note: String)

private val CHOICES = listOf(
    ModelChoice("claude", "Claude", "Pro or Max plan."), // i18n-ignore: names; the notes are translated where they show
    ModelChoice("codex", "ChatGPT", "Plus or Pro plan."), // i18n-ignore: names; the notes are translated where they show
    ModelChoice("antigravity", "Google Gemini", "A Google account."), // i18n-ignore: names; the notes are translated where they show
    ModelChoice("openrouter", "OpenRouter", "Pay per use, or free with Ollama or LM Studio."), // i18n-ignore: names; the notes are translated where they show
)

/**
 * The setup wizard after the join (docs/phone-setup.md "After the join"): P1 the name and the use, P2 the AI account
 * (required on a server), P3 GitHub (only when Also for code), P7 the launch screen, driven by [SetupFlow] on a server
 * ([SetupFlow.PHONE] with `onServer`), Back through its history. The server's tour (`/api/onboarding`) keeps each step;
 * a step done elsewhere moves the start on, and a tour finished elsewhere closes this screen.
 * `onFinish(task)`: the setup task's id (Start setup with my agent), or null (Look around first).
 * `replay`: opened again by the person (Settings › App › Welcome tour): a finished tour starts over at P1 with today's
 * name and developer view instead of closing at once.
 */
@Composable
fun OnboardingScreen(api: Api, shared: Boolean, adds: Boolean, replay: Boolean = false, onFinish: (String?) -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    val ctx = SetupFlow.PHONE.copy(onServer = true)
    var saved by rememberSaveable { mutableStateOf(SetupFlow.encode(SetupFlow.begin(ctx))) }
    val flow = SetupFlow.decode(saved) ?: SetupFlow.begin(ctx)
    fun set(f: SetupFlow.Flow) { saved = SetupFlow.encode(f) }
    var view by remember { mutableStateOf<JsonObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var started by rememberSaveable { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf<String?>(null) }
    // A replay's ticks start as they are now, so going through it changes nothing by itself (an untouched box would
    // turn the developer view off).
    var devNow by rememberSaveable { mutableStateOf(false) }

    suspend fun send(body: Map<String, Any?>): JsonObject = Onboarding.parse(api.call("/api/onboarding", "POST", body)).also { view = it }
    fun mark(step: String, action: String, value: Any? = null) {
        scope.launch { runCatching { send(buildMap { put("step", step); put("action", action); if (value != null) put("value", value) }) }.onFailure { error = it.message } }
    }
    fun finish(then: String) {
        busy = true; error = null
        scope.launch {
            runCatching { send(mapOf("action" to "finish", "then" to then)) }
                .onSuccess { v -> onFinish(if (then == "agent") v.str("task").ifEmpty { null } else null) }
                .onFailure { error = it.message }
            busy = false
        }
    }
    fun forward(patch: SetupFlow.Answers = SetupFlow.Answers()) = set(SetupFlow.forward(SetupFlow.decode(saved) ?: flow, ctx, patch).flow)

    // Register the phone's steps; on the first answer, start on the server's first open step.
    fun register() {
        error = null
        scope.launch {
            runCatching { send(mapOf("action" to "steps", "steps" to Onboarding.STEPS)) }
                .onSuccess { v ->
                    if (v.bool("finished") && replay) {
                        if (!started) {
                            started = true
                            devNow = runCatching { Onboarding.developerOn(api) }.getOrDefault(false)
                            set(SetupFlow.jump(SetupFlow.begin(ctx), "hello", commit = true))
                        }
                        return@onSuccess
                    }
                    if (v.bool("finished")) { onFinish(v.str("task").takeIf { v.str("then") == "agent" && it.isNotEmpty() }); return@onSuccess }
                    if (!started) {
                        started = true
                        val f = SetupFlow.decode(saved) ?: flow
                        val target = Onboarding.screenOf(v.str("current").ifEmpty { null }) ?: "intro"
                        val dev = v.objs("steps").firstOrNull { it.str("id") == "use" }?.obj("value")?.bool("dev") == true
                        // P1 done elsewhere (its use answer says whether GitHub shows): on to the first open step.
                        if (target != f.at) set(SetupFlow.jump(f.copy(answers = f.answers.copy(dev = dev)), target))
                    }
                }
                .onFailure { error = it.message }
        }
    }
    LaunchedEffect(Unit) { register() }
    // Every 3 s: a tour an agent or another device finished closes here too (not a replay: that tour is finished).
    LaunchedEffect(Unit) {
        while (!replay) {
            delay(3_000)
            val v = runCatching { Onboarding.parse(api.call("/api/onboarding")) }.getOrNull() ?: continue
            if (v.bool("finished")) { onFinish(v.str("task").takeIf { v.str("then") == "agent" && it.isNotEmpty() }); return@LaunchedEffect }
        }
    }

    if (adding) {
        BackHandler { adding = false }
        dev.taskdesk.mobile.ui.AddAccountScreen(api, shared = shared, adds = adds, onChanged = {}, onBack = { adding = false })
        return
    }
    val canBack = SetupFlow.canBack(flow)
    BackHandler(enabled = canBack) { set(SetupFlow.back(flow)) }
    // A replay closes with Back on its first screen, as any page opened from Settings.
    BackHandler(enabled = replay && !canBack) { onFinish(null) }
    val first = name?.trim()?.takeIf { it.isNotEmpty() }
        ?: view?.objs("steps")?.firstOrNull { it.str("id") == "hello" }?.let { (it["value"] as? JsonPrimitive)?.content }?.trim()?.takeIf { it.isNotEmpty() }

    Column(Modifier.fillMaxSize().safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            if (canBack) IconButton(onClick = { set(SetupFlow.back(flow)) }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) }
            else Box(Modifier.size(48.dp))
            PhaseBar(SetupFlow.phaseStates(flow, ctx), Modifier.weight(1f))
            if (replay) IconButton(onClick = { onFinish(null) }) { Icon(Icons.Filled.Close, tr("Close")) }
        }
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (view == null && !started) {
                if (error == null) SkeletonRows(3)
                else {
                    Text(error.orEmpty(), color = p.danger)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = { register() }) { Text(tr("Try again")) }
                        TextButton(onClick = { onFinish(null) }) { Text(tr("Look around first")) }
                    }
                }
                return@Column
            }
            when (flow.at) {
                "hello" -> HelloScreen(first.orEmpty(), everydayAt = replay, devAt = devNow) { typed, everyday, dev ->
                    name = typed.trim()
                    if (typed.isNotBlank()) mark("hello", "done", typed.trim()) else mark("hello", "skip")
                    if (everyday || dev) mark("use", "done", mapOf("everyday" to everyday, "dev" to dev)) else mark("use", "skip")
                    forward(SetupFlow.Answers(dev = dev))
                }
                "model" -> ModelScreen(api, onAdd = { adding = true }) { done ->
                    scope.launch {
                        runCatching { send(mapOf("step" to "model", "action" to "done")) }
                            .onSuccess { done(null); forward() }
                            .onFailure { e -> done(if (e is ApiException && e.code == 409) tr("No AI account is connected yet. Connect one first.") else e.message) }
                    }
                }
                "github" -> GithubScreen(api, onDone = { mark("github", "done"); forward() }, onSkip = { mark("github", "skip"); forward() })
                else -> IntroScreen(first, busy, onStart = { finish("agent") }, onLater = { finish("none") })
            }
            error?.let { Text(it, color = p.danger) }
        }
    }
}

/** P1: the first name and what Taskdesk is for (neither ticked at first, as on the desktop). */
@Composable
private fun HelloScreen(known: String, everydayAt: Boolean = false, devAt: Boolean = false, onNext: (String, Boolean, Boolean) -> Unit) {
    val p = LocalPalette.current
    var typed by rememberSaveable { mutableStateOf(known) }
    var everyday by rememberSaveable { mutableStateOf(everydayAt) }
    var dev by rememberSaveable(devAt) { mutableStateOf(devAt) }
    WizardTitle(tr(SetupFlow.screen("hello").title))
    OutlinedTextField(value = typed, onValueChange = { typed = it.take(40) }, singleLine = true, label = { Text(tr("First name")) }, modifier = Modifier.fillMaxWidth())
    Text(tr("What will you use Taskdesk for? Pick one or both."), color = p.inkMuted)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Tick(everyday, tr("Everyday work"), tr("Email, documents, research, websites.")) { everyday = it }
        Tick(dev, tr("Also for code"), tr("Agents work in your GitHub repositories. Turns on the developer view; Settings › App can change it.")) { dev = it }
    }
    Primary(tr("Continue")) { onNext(typed, everyday, dev) }
}

@Composable
private fun Tick(on: Boolean, title: String, about: String, onChange: (Boolean) -> Unit) {
    val p = LocalPalette.current
    Surface(
        shape = RoundedCornerShape(12.dp), color = p.surface,
        border = BorderStroke(if (on) 2.dp else 1.dp, if (on) p.ink else p.line),
        modifier = Modifier.fillMaxWidth().toggleable(value = on, role = Role.Checkbox, onValueChange = onChange),
    ) {
        Row(Modifier.padding(horizontal = 8.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = on, onCheckedChange = null)
            Column(Modifier.padding(start = 8.dp).weight(1f)) {
                Text(title, color = p.ink, fontWeight = FontWeight.Medium)
                Text(about, color = p.inkFaint, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

/**
 * P2: the AI account, required on a server (no Skip). Claude and OpenRouter connect here (Settings › AI providers' add
 * flow); ChatGPT and Google Gemini sign in with a terminal on the server, so this screen says where (PHONE_WHY
 * "model:signin") and goes on once a model is connected: it checks every few seconds.
 */
@Composable
private fun ModelScreen(api: Api, onAdd: () -> Unit, onContinue: ((String?) -> Unit) -> Unit) {
    val p = LocalPalette.current
    var pick by rememberSaveable { mutableStateOf("claude") }
    var ready by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        while (true) {
            val providers = runCatching { api.providers() }.getOrNull()
            val accounts = runCatching { api.accounts() }.getOrNull()
            ready = providers.orEmpty().any { it.ready } || accounts.orEmpty().isNotEmpty()
            delay(3_000)
        }
    }
    WizardTitle(
        if (ready) tr("Your AI account is connected") else tr(SetupFlow.screen("model").title),
        if (ready) tr("That is the one thing Taskdesk needs. Then an agent sets up the rest with you: your apps and the phone.")
        else tr("Your agents think with an AI subscription you already have. Sign in once; Taskdesk uses it for every chat."),
    )
    Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        CHOICES.forEach { c -> Choice(pick == c.id, c.label, tr(c.note)) { pick = c.id } }
    }
    when (pick) {
        "claude" -> OutlinedButton(onClick = onAdd, modifier = Modifier.fillMaxWidth()) { Text(tr("Sign in with Claude")) }
        "openrouter" -> OutlinedButton(onClick = onAdd, modifier = Modifier.fillMaxWidth()) { Text(tr("Add key")) }
        else -> Surface(shape = RoundedCornerShape(12.dp), color = p.bubble, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(if (pick == "codex") tr("Sign in with ChatGPT") else tr("Sign in with Google"), color = p.ink, fontWeight = FontWeight.SemiBold)
                Text(tr("Its sign-in runs in a terminal on your server. Sign in from the desktop app or a browser in Settings › AI providers; this screen goes on once it is connected."), color = p.ink, style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
    if (!ready) Busy(tr("Waiting for a connected AI account…"))
    note?.let { Text(it, color = p.danger) }
    Primary(tr("Continue"), enabled = ready, busy = sending) {
        sending = true; note = null
        onContinue { err -> sending = false; note = err }
    }
}

/** P3: GitHub by device code (POST /api/github/login, then GET /api/github/login/<id> for the one-time code). */
@Composable
private fun GithubScreen(api: Api, onDone: () -> Unit, onSkip: () -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val clip = LocalClipboardManager.current
    var terminal by remember { mutableStateOf<String?>(null) }
    var code by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    var signedIn by remember { mutableStateOf(false) }
    var installUrl by remember { mutableStateOf("") }
    var note by remember { mutableStateOf<String?>(null) }
    var starting by remember { mutableStateOf(false) }

    suspend fun readApp() {
        runCatching { Onboarding.parse(api.call("/api/github/app")) }.onSuccess { installUrl = it.str("installUrl"); if (it.bool("signedIn")) signedIn = true }
    }
    LaunchedEffect(Unit) { readApp() }
    LaunchedEffect(terminal) {
        val id = terminal ?: return@LaunchedEffect
        while (true) {
            val r = runCatching { Onboarding.parse(api.call("/api/github/login/" + java.net.URLEncoder.encode(id, "UTF-8"))) }.getOrNull()
            if (r != null) {
                code = r.str("code"); url = r.str("url")
                if (r.bool("done")) {
                    terminal = null
                    if (r.bool("ok")) { signedIn = true; readApp() } else note = tr("The sign-in did not finish. Try again.")
                    return@LaunchedEffect
                }
            }
            delay(2_000)
        }
    }

    WizardTitle(
        if (signedIn) tr("GitHub is connected") else tr(SetupFlow.screen("github").title),
        tr("Agents report bugs as issues for you, and code only in the repositories you pick. You can do it later too: it stays on the setup checklist."),
    )
    when {
        signedIn -> {
            if (installUrl.isNotEmpty()) TextButton(onClick = { openUrl(ctx, installUrl) }) { Text(tr("Pick repositories")) }
            Primary(tr("Continue"), onClick = onDone)
        }
        terminal != null -> {
            if (code.isEmpty()) Busy(tr("Starting…"))
            else {
                Text(tr("Type this code on GitHub:"), color = p.inkMuted)
                Text(code, style = MaterialTheme.typography.headlineMedium.copy(fontFamily = FontFamily.Monospace, fontSize = 32.sp), color = p.ink)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { clip.setText(AnnotatedString(code)) }) { Text(tr("Copy")) }
                    Button(onClick = { openUrl(ctx, url.ifEmpty { "https://github.com/login/device" }) }) { Text(tr("Open github.com/login/device")) }
                }
                Text(tr("Finish signing in on GitHub. Taskdesk continues automatically."), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
            }
            TextButton(onClick = onSkip, modifier = Modifier.fillMaxWidth()) { Text(tr("Skip for now")) }
        }
        else -> {
            note?.let { Text(it, color = p.danger) }
            Primary(tr("Sign in to GitHub"), busy = starting) {
                starting = true; note = null
                scope.launch {
                    runCatching { Onboarding.parse(api.call("/api/github/login", "POST", mapOf("star" to false))) }
                        .onSuccess { terminal = it.str("terminalId").ifEmpty { null }; code = ""; if (terminal == null) note = tr("The sign-in did not finish. Try again.") }
                        .onFailure { note = it.message }
                    starting = false
                }
            }
            TextButton(onClick = onSkip, modifier = Modifier.fillMaxWidth()) { Text(tr("Skip for now")) }
        }
    }
}

/** P7: the launch screen. Start setup with my agent opens the setup chat; Look around first closes the tour. */
@Composable
private fun IntroScreen(first: String?, busy: Boolean, onStart: () -> Unit, onLater: () -> Unit) {
    val p = LocalPalette.current
    Text(tr("You’re ready"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
    WizardTitle(
        if (first != null) tr("Nice work, {name}. Now let’s make Taskdesk yours.", "name" to first) else tr("Nice work. Now let’s make Taskdesk yours."),
        tr("Finish setting up and customizing Taskdesk with your agent, in a chat: it asks what you work on and walks you through each step. Every step can be skipped."),
    )
    Primary(tr(SetupFlow.screen("intro").primary), busy = busy, onClick = onStart)
    TextButton(onClick = onLater, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text(tr("Look around first")) }
}
