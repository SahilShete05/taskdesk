package dev.taskdesk.mobile.setup

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.ui.StatusKind
import dev.taskdesk.mobile.ui.StatusMark
import dev.taskdesk.mobile.ui.IconLabel
import dev.taskdesk.mobile.ui.NumberedStep
import dev.taskdesk.mobile.ui.LocalPalette
import dev.taskdesk.mobile.ui.QrScanner
import dev.taskdesk.mobile.ui.cameraAllowed
import dev.taskdesk.mobile.ui.hasCamera
import dev.taskdesk.mobile.ui.openPrivacy
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.TimeZone
import dev.taskdesk.mobile.ui.busy
import dev.taskdesk.mobile.ui.ShimmerText

/** S2: the hosting companies Taskdesk rents a server at (electron/cloudcreate.cjs), with one line each (web/ServerWizard.tsx HOSTS). */
private class Host(val id: String, val name: String, val note: String)

private val HOSTS = listOf(
    Host("hetzner", "Hetzner", "Lowest price in Europe. Data centers in Germany and Finland, the US and Singapore."), // i18n-ignore: translated where it shows
    Host("digitalocean", "DigitalOcean", "Simple key setup. Data centers in North America, Europe, Asia and Australia."), // i18n-ignore: translated where it shows
    Host("vultr", "Vultr", "Data centers worldwide."), // i18n-ignore: translated where it shows
    Host("linode", "Akamai (Linode)", "Data centers worldwide."), // i18n-ignore: translated where it shows
)

/** S3: where the API key is made, per hosting company (the company's own menu words, quoted). */
private val KEY_STEPS = mapOf(
    "hetzner" to listOf("Open a project (or create one), then go to Security › API tokens.", "Click “Generate API token”, pick “Read & Write”, and copy it."), // i18n-ignore: translated where it shows
    "digitalocean" to listOf("Go to API › Tokens and click “Generate New Token”.", "Give it full access and copy it."), // i18n-ignore: translated where it shows
    "vultr" to listOf("Go to Account › API and click “Enable API”.", "Under Access Control, allow “Any IPv4” (your phone’s IP address changes with its network), then copy the key."), // i18n-ignore: translated where it shows
    "linode" to listOf("Go to your profile › API Tokens and click “Create a Personal Access Token”.", "Set “Linodes” to Read/Write, then copy the token."), // i18n-ignore: translated where it shows
    "hostinger" to listOf("Go to your profile › API and click “New token”.", "Copy the token."), // i18n-ignore: translated where it shows
)
private const val KEY_STEP_ANY = "Make an API key with permission to create servers, and copy it." // i18n-ignore: translated where it shows

/** S4: the three sizes in plain words (web/ServerWizard.tsx TIER). */
private val TIER = mapOf(
    "small" to Triple("Small", "2 CPUs, 4 GB", "Fine to try it out."), // i18n-ignore: translated where it shows
    "rec" to Triple("Recommended", "4 CPUs, 8 GB", "Fits one person with several agents at once."), // i18n-ignore: translated where it shows
    "team" to Triple("Team", "8 CPUs, 16 GB", "For a team."), // i18n-ignore: translated where it shows
)

/** S1's lede (a key with dollar signs, kept out of a string template). */
private const val RENT_LEDE = "Taskdesk rents a small server for you at a hosting company. It costs about \$10 to \$50 a month, depending on the company and size, and you pay them directly. Your agents keep working while this computer is off, and you can answer them from your phone." // i18n-ignore: translated where it shows

/** The watch's phases after which nothing more comes (setupclaim.cjs). */
private val ENDED = setOf("joined", "gone", "tampered", "expired", "noreport")

/**
 * The setup wizard before the phone has a server (docs/phone-setup.md "The same wizard as the desktop app"): S1 where,
 * S2 the hosting company, S3 its API key, S4 the plan, S6 another company, S7 its steps, S8 one command, S9 a coding
 * agent, S5 the install live and J1 the invite link, driven by [SetupFlow] with [SetupFlow.PHONE], with the desktop
 * app's words (web/ServerWizard.tsx). Renting and the watch run in [PhoneSetup]. `onPair`: a pasted or scanned code
 * (Store.pair; false when it is none); `onConnect(code, done)`: the new server's join code, `done(true)` once paired.
 */
@Composable
fun ServerWizard(joining: Boolean, joinError: String?, onPair: (String) -> Boolean, onConnect: (String, (Boolean) -> Unit) -> Unit, onDemo: () -> Unit) {
    val ctx = SetupFlow.PHONE
    var saved by rememberSaveable { mutableStateOf(SetupFlow.encode(SetupFlow.begin(ctx))) }
    val flow = SetupFlow.decode(saved) ?: SetupFlow.begin(ctx)
    fun set(f: SetupFlow.Flow) { saved = SetupFlow.encode(f) }
    fun go(patch: SetupFlow.Answers = SetupFlow.Answers()) { set(SetupFlow.forward(SetupFlow.decode(saved) ?: flow, ctx, patch).flow) }
    fun jump(to: String, commit: Boolean = false) { set(SetupFlow.jump(SetupFlow.decode(saved) ?: flow, to, commit)) }

    val model by PhoneSetup.model.collectAsState()
    val watch by PhoneSetup.watch.collectAsState()
    val end by PhoneSetup.end.collectAsState()
    val ask by PhoneSetup.join.collectAsState()
    val texts by PhoneSetup.texts.collectAsState()
    val pageError by PhoneSetup.error.collectAsState()
    val watching by PhoneSetup.watching.collectAsState()
    val at = flow.at

    // A setup that already runs (the app was closed): straight to its progress, once.
    var resumed by rememberSaveable { mutableStateOf(false) }
    val creating = model?.let { it.bool("creating") || it.str("step") == "creating" } == true
    LaunchedEffect(watching, creating, at) {
        if (resumed || at != "where") return@LaunchedEffect
        if (creating) { resumed = true; jump("progress", commit = true) } else if (watching) { resumed = true; jump("progress") }
    }
    // A code from the camera app or a link: the invite screen; the new server's join offer: its progress.
    LaunchedEffect(joining, joinError) { if ((joining || joinError != null) && at != "invite" && at != "progress") jump("invite") }
    LaunchedEffect(ask) { if (ask != null && at != "progress") jump("progress") }

    // S6–S9 need the watcher started (one token for all of them); never on the rent path.
    val needsSetup = at == "host-other" || at == "manual" || at == "command" || at == "agent"
    LaunchedEffect(needsSetup) { if (needsSetup) PhoneSetup.startSetup() }
    // Once the server reports its first step, S7, S8 and S9 go on to the progress by themselves.
    val reported = watch?.let { it.str("phase").isNotEmpty() && it.str("phase") != "waiting" } == true
    var autoOn by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(at, reported) {
        // Once only: Back from the progress stays on the screen before it.
        if (reported && !autoOn && (at == "manual" || at == "command" || at == "agent")) autoOn = true
        else return@LaunchedEffect
        go(if (at == "manual") SetupFlow.Answers(useKey = false) else SetupFlow.Answers())
    }

    val who = SetupFlow.company(flow)
    val providers = texts?.objs("providers").orEmpty()
    val prov = providers.firstOrNull { it.str("id") == who }
    val companyName = HOSTS.firstOrNull { it.id == who }?.name ?: (if (who == "other") tr("your hosting company") else prov?.str("name"))
        ?: model?.str("providerName").orEmpty()

    fun goBack() {
        if (at == "host-key") PhoneSetup.act("cancel")
        if (at == "host-plan") PhoneSetup.act("back")
        set(SetupFlow.back(flow))
    }
    val canBack = SetupFlow.canBack(flow)
    BackHandler(enabled = canBack) { goBack() }

    val p = LocalPalette.current
    val def = SetupFlow.screen(at)
    Column(Modifier.fillMaxSize().safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            if (canBack) IconButton(onClick = ::goBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) }
            else Box(Modifier.size(48.dp))
            PhaseBar(SetupFlow.phaseStates(flow, ctx), Modifier.weight(1f))
        }
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            pageError?.let { Text(tr(it), color = p.danger) }
            when (at) {
                "where" -> WhereScreen(flow, onGo = { go(SetupFlow.Answers(where = it)) }, onDemo = onDemo)
                "own-server" -> OwnServerScreen(flow) { pick -> go(SetupFlow.Answers(ownServer = pick)) }
                "host" -> HostScreen(flow) { pick -> go(SetupFlow.Answers(host = pick)) }
                "host-key" -> HostKeyScreen(flow, who, companyName, model) { byHand -> go(SetupFlow.Answers(byHand = byHand)) }
                "host-plan" -> HostPlanScreen(companyName, model) { go() }
                "host-other" -> HostOtherScreen(providers, texts != null, flow) { go(SetupFlow.Answers(other = it)) }
                "manual" -> ManualScreen(flow, who, companyName, prov, texts != null) { useKey -> go(SetupFlow.Answers(useKey = useKey)) }
                "command" -> CommandScreen(texts) { go() }
                "agent" -> AgentScreen(texts) { go() }
                "progress" -> ProgressScreen(model, watch, end, companyName, prov) {
                    PhoneSetup.forget(joined = false)
                    PhoneSetup.act("cancel")
                    jump("where", commit = true)
                }
                "invite" -> InviteScreen(joining, joinError, onPair)
                else -> Text(tr(def.title), style = MaterialTheme.typography.headlineSmall, color = p.ink)
            }
        }
    }
    ask?.let { a ->
        var connecting by remember(a) { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { if (!connecting) PhoneSetup.dismissJoin() },
            title = { Text(tr("Connect to your new server?")) },
            text = { Text(tr("Taskdesk at {control} ({ip}). Connect only to your own server.", "control" to a.control, "ip" to a.ip)) },
            confirmButton = {
                Button(enabled = !connecting, onClick = {
                    connecting = true
                    onConnect(a.code) { ok -> connecting = false; if (ok) PhoneSetup.forget(joined = true) else PhoneSetup.dismissJoin() }
                }) { Text(if (connecting) tr("Connecting…") else tr("Connect")) }
            },
            dismissButton = { TextButton(enabled = !connecting, onClick = { PhoneSetup.dismissJoin() }) { Text(tr("Not now")) } },
        )
    }
}

/** The phases of the wizard, compact: done ones ticked, the one now in ink, the rest faint. */
@Composable
internal fun PhaseBar(states: List<SetupFlow.PhaseState>, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    Row(modifier.padding(horizontal = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        states.forEach { s ->
            val label = (if (s.state == "done") "✓ " else "") + tr(s.label) // i18n-ignore: a tick
            Text(
                label,
                style = MaterialTheme.typography.labelMedium,
                color = when (s.state) { "now" -> p.ink; "done" -> p.inkMuted; else -> p.inkFaint },
                fontWeight = if (s.state == "now") FontWeight.SemiBold else FontWeight.Normal,
                maxLines = 1,
            )
        }
    }
}

@Composable
internal fun WizardTitle(text: String, lede: String? = null) {
    val p = LocalPalette.current
    Text(text, style = MaterialTheme.typography.headlineSmall, color = p.ink, fontWeight = FontWeight.SemiBold)
    if (!lede.isNullOrEmpty()) Text(lede, color = p.inkMuted)
}

@Composable
internal fun Primary(label: String, enabled: Boolean = true, busy: Boolean = false, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled && !busy, modifier = Modifier.fillMaxWidth()) {
        Text(label, Modifier.busy(busy))
    }
}

@Composable
private fun Note(text: String) = Text(text, color = LocalPalette.current.inkFaint, style = MaterialTheme.typography.bodySmall)

@Composable
private fun WhereScreen(flow: SetupFlow.Flow, onGo: (String) -> Unit, onDemo: () -> Unit) {
    val ctx = LocalContext.current
    val a = flow.answers.where
    var pick by rememberSaveable { mutableStateOf(if (a == "existing") "existing" else "rent") }
    WizardTitle(tr(SetupFlow.screen("where").title), tr("Taskdesk runs on a small server that stays on while your computer sleeps, so your agents keep working and you can reach them from your phone."))
    Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Choice(pick == "rent", tr("Set up a new server for me"), null) { pick = "rent" }
        Choice(pick == "existing", tr("I already have a server"), null) { pick = "existing" }
    }
    Primary(tr("Continue")) { onGo(pick) }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
        TextButton(onClick = onDemo) { Text(tr("Try the demo"), style = MaterialTheme.typography.bodySmall) }
        TextButton(onClick = { openPrivacy(ctx) }) { Text(tr("Privacy policy"), style = MaterialTheme.typography.bodySmall) }
    }
}

@Composable
private fun OwnServerScreen(flow: SetupFlow.Flow, onGo: (String) -> Unit) {
    val a = flow.answers.ownServer
    var pick by rememberSaveable { mutableStateOf(if (a == "invite") "invite" else "install") }
    WizardTitle(tr(SetupFlow.screen("own-server").title), tr("Choose whether you need to install Taskdesk on this server or connect to an existing installation."))
    Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Choice(pick == "install", tr("Taskdesk is not on the server yet"), tr("Install Taskdesk on an Ubuntu server you already rent. You run one command and Taskdesk does the rest."), badge = tr("Default")) { pick = "install" }
        Choice(pick == "invite", tr("Taskdesk is already installed on my server"), tr("You set it up before and have an invite link from it.")) { pick = "invite" }
    }
    Primary(tr("Continue")) { onGo(pick) }
}

@Composable
private fun HostScreen(flow: SetupFlow.Flow, onGo: (String) -> Unit) {
    val tz = remember { TimeZone.getDefault().id }
    val rec = SetupFlow.recommendedHost(tz)
    val shown = HOSTS.filter { it.id == rec } + HOSTS.filter { it.id != rec }
    var pick by rememberSaveable { mutableStateOf(flow.answers.host ?: rec) }
    WizardTitle(tr(SetupFlow.screen("host").title), tr("You rent the server there and pay them directly. Taskdesk does the setup."))
    Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        shown.forEach { h ->
            val note = if (h.id == "hetzner" && !SetupFlow.inEurope(tz)) tr("Lowest price in Europe, but much more expensive outside Europe.") else tr(h.note)
            Choice(pick == h.id, h.name, note, badge = if (h.id == rec) tr("Recommended") else null) { pick = h.id }
        }
        Choice(pick == "other", tr("Another hosting company"), tr("AWS, Hostinger, OVHcloud and more, or let a coding agent do it.")) { pick = "other" }
    }
    Primary(tr("Continue")) { onGo(pick) }
}

@Composable
private fun HostKeyScreen(flow: SetupFlow.Flow, who: String?, company: String, model: JsonObject?, onGo: (Boolean) -> Unit) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val clip = LocalClipboardManager.current
    var key by remember { mutableStateOf("") }
    var sent by remember { mutableStateOf(false) }
    val fromSteps = flow.history.lastOrNull() == "manual"
    // The engine runs this company's flow: its token step (from S2, from Hostinger's steps, or after the app was closed).
    LaunchedEffect(who) {
        val m = PhoneSetup.model.value
        if (who != null && who != "other" && (m == null || m.str("provider") != who || m.str("step") == "provider")) PhoneSetup.open(who)
    }
    // Once the engine read the account with the key (its plan step), on to S4.
    LaunchedEffect(model) {
        val m = model ?: return@LaunchedEffect
        if (sent && m.str("step") == "plan" && m.str("busy").isEmpty()) { sent = false; onGo(false) }
        if (sent && m.str("error").isNotEmpty()) sent = false
    }
    val busy = sent || model?.str("busy").orEmpty().isNotEmpty()
    WizardTitle(
        tr(SetupFlow.screen("host-key").title, "company" to company),
        tr("Taskdesk rents the server in your {company} account. For that it needs an API key: a password that only lets Taskdesk manage servers there.", "company" to company),
    )
    val steps = listOf(tr("Open {company} and sign in, or create a free account.", "company" to company)) + (KEY_STEPS[who.orEmpty()] ?: listOf(KEY_STEP_ANY)).map { tr(it) } + tr("Paste it here:")
    steps.forEachIndexed { i, s -> NumberedStep(i + 1, s) }
    model?.str("tokenUrl")?.takeIf { it.isNotEmpty() }?.let { url -> OutlinedButton(onClick = { openUrl(ctx, url) }) { Text(tr("Open {company}", "company" to company)) } }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = key, onValueChange = { key = it }, singleLine = true, modifier = Modifier.weight(1f),
            label = { Text(tr("API key")) },
            placeholder = { model?.str("tokenMasked")?.takeIf { it.isNotEmpty() }?.let { Text(it) } },
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
            enabled = !busy,
        )
        OutlinedButton(onClick = { key = clip.getText()?.text?.trim().orEmpty() }, enabled = !busy) { Text(tr("Paste")) }
    }
    model?.let { m -> if (m.str("busy").isNotEmpty()) Busy(engineText(m, "busy")); ErrorText(m) }
    Note(tr("The key stays on this phone and is deleted once your server runs."))
    Primary(if (busy) tr("Checking the key…") else tr("Continue"), enabled = key.isNotBlank() && model != null, busy = busy) {
        // The key goes to the engine once and leaves this screen's state at once.
        PhoneSetup.token(key.trim()); key = ""; sent = true
    }
    if (!fromSteps && who != "hostinger") TextButton(onClick = { onGo(true) }) { Text(tr("Create the server by hand instead")) }
}

@Composable
private fun HostPlanScreen(company: String, model: JsonObject?, onRented: () -> Unit) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    var renting by remember { mutableStateOf(false) }
    // The Create started (it answers at once with `creating`): on to the progress, no way back into renting.
    LaunchedEffect(model, renting) {
        val m = model ?: return@LaunchedEffect
        if (renting && (m.bool("creating") || m.str("step") == "creating" || m.str("step") == "done")) { renting = false; onRented() }
        if (renting && m.str("error").isNotEmpty() && m.str("step") == "plan") renting = false
    }
    val setupKind = model?.str("kind") == "setup"
    WizardTitle(
        tr(SetupFlow.screen("host-plan").title),
        if (setupKind) tr("Taskdesk sets up one VPS you bought at {company}. Only a VPS that is not set up yet shows here.", "company" to company)
        else tr("The recommended size fits one person with several agents at once."),
    )
    val m = model
    if (m == null || m.str("step") != "plan") {
        if (m != null) { if (m.str("busy").isNotEmpty()) Busy(engineText(m, "busy")) else Busy(tr("One moment…")); ErrorText(m) } else Busy(tr("One moment…"))
        return
    }
    Pending(m)
    if (setupKind) {
        val vps = m.objs("vps")
        if (vps.isEmpty()) Text(tr("No VPS waits for its setup at {company}.", "company" to company), color = p.inkMuted)
        Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            vps.forEach { v ->
                Choice(v.str("id") == m.str("vpsId"), v.str("hostname").ifEmpty { v.str("plan") }, listOf(v.str("plan"), engineText(v, "spec"), v.str("ip")).filter { it.isNotEmpty() }.joinToString(" · ")) { PhoneSetup.act("vps", mapOf("id" to v.str("id"))) }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { PhoneSetup.act("reload") }) { Text(tr("Look again")) }
            m.str("buyUrl").takeIf { it.isNotEmpty() }?.let { url -> TextButton(onClick = { openUrl(ctx, url) }) { Text(tr("Buy a VPS at {company}", "company" to company)) } }
        }
    } else {
        val regions = m.objs("regions")
        if (regions.isNotEmpty()) {
            Text(tr("Location"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
            Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                regions.forEach { r -> Choice(r.str("id") == m.str("region"), tr(r.str("label")), null) { PhoneSetup.act("region", mapOf("id" to r.str("id"))) } }
            }
        }
        val tiers = m.objs("tiers")
        if (tiers.isNotEmpty()) {
            Text(tr("Size"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
            Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                tiers.forEach { t ->
                    val name = TIER[t.str("id")]
                    val title = if (name != null) tr(name.first) + " · " + tr(name.second) else tr(t.str("label"))
                    val about = if (!t.bool("available")) tr("Not offered in this location. Pick another location.")
                    else listOfNotNull(t.str("price").takeIf { it.isNotEmpty() }?.let { tr("{price} a month.", "price" to it) }, name?.let { tr(it.third) } ?: tr(t.str("note"))).joinToString(" ")
                    Choice(t.str("id") == m.str("tier"), title, about, enabled = t.bool("available")) { PhoneSetup.act("tier", mapOf("id" to t.str("id"))) }
                }
            }
        }
    }
    if (m.str("busy").isNotEmpty()) Busy(engineText(m, "busy"))
    ErrorText(m)
    val price = m.str("price")
    if (!setupKind && price.isNotEmpty()) Note(tr("{company} bills you {price} a month until you delete the server.", "company" to company, "price" to price))
    val ready = if (setupKind) m.str("vpsId").isNotEmpty() else m.str("size").isNotEmpty() || price.isNotEmpty()
    val label = if (setupKind) tr("Set up this VPS") else if (price.isNotEmpty()) tr(SetupFlow.screen("host-plan").primary, "price" to price) else tr("Rent server")
    Primary(label, enabled = ready && m.str("busy").isEmpty(), busy = renting) { renting = true; PhoneSetup.act("create") }
}

/** An unfinished create (the pending record): what it means, its console and Forget it (asked twice). */
@Composable
private fun Pending(m: JsonObject) {
    val pd = m.obj("pending") ?: return
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val name = pd.str("providerName")
    WarnBox {
        Text(tr("A server creation at {company} did not finish", "company" to name), color = p.ink, fontWeight = FontWeight.Medium)
        Text(tr("It may have made a server. Taskdesk looks for that server before it makes a new one."), color = p.ink)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            pd.str("consoleUrl").takeIf { it.isNotEmpty() }?.let { url -> TextButton(onClick = { openUrl(ctx, url) }) { Text(tr("Open {company}", "company" to name)) } }
            if (m.bool("confirmForget")) {
                TextButton(onClick = { PhoneSetup.act("forget", mapOf("sure" to "1")) }) { Text(tr("Yes, forget it"), color = p.danger) }
                TextButton(onClick = { PhoneSetup.act("unforget") }) { Text(tr("Keep it")) }
            } else TextButton(onClick = { PhoneSetup.act("forget") }) { Text(tr("Forget it")) }
        }
    }
}

@Composable
private fun HostOtherScreen(providers: List<JsonObject>, loaded: Boolean, flow: SetupFlow.Flow, onGo: (String) -> Unit) {
    val others = providers.filter { it.str("id") !in SetupFlow.RENT }
    var pick by rememberSaveable { mutableStateOf(flow.answers.other ?: "lightsail") }
    val list = others.map { it.str("id") } + "agent"
    val chosen = if (pick in list) pick else list.first()
    WizardTitle(tr(SetupFlow.screen("host-other").title), tr("You create the server there yourself, with a short setup text from Taskdesk. Or a coding agent does it for you."))
    if (!loaded) Busy(tr("One moment…"))
    Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        others.forEach { o ->
            val other = o.str("id") == "other"
            Choice(chosen == o.str("id"), if (other) tr("Any other hosting company") else o.str("name"), if (other) tr("Any server with Ubuntu 24.04.") else tr(o.str("where"))) { pick = o.str("id") }
        }
        Choice(chosen == "agent", tr("Let my coding agent do it"), tr("Claude Code, Codex or another coding agent creates the server for you.")) { pick = "agent" }
    }
    Primary(tr("Continue"), enabled = others.isNotEmpty() || chosen == "agent") { onGo(chosen) }
}

@Composable
private fun ManualScreen(flow: SetupFlow.Flow, who: String?, company: String, prov: JsonObject?, loaded: Boolean, onGo: (Boolean) -> Unit) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val clip = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    var flash by remember { mutableStateOf<String?>(null) }
    val line = prov?.str("kind") == "line"
    WizardTitle(
        tr(SetupFlow.screen("manual").title, "company" to company),
        if (line) tr("You create the server in your {company} account, then paste a short setup text into its console. It installs Taskdesk on its own.", "company" to company)
        else tr("You create the server in your {company} account. A short setup text makes it install Taskdesk on its own.", "company" to company),
    )
    if (prov == null) {
        if (!loaded) Busy(tr("One moment…"))
        return
    }
    prov.arr("steps").mapNotNull { (it as? JsonPrimitive)?.content }.forEachIndexed { i, s -> NumberedStep(i + 1, tr(s)) }
    val data = prov.str("userData")
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton(onClick = { clip.setText(AnnotatedString(data)); copied = true }) { Text(if (copied) tr("Copied") else tr("Copy setup text")) }
        prov.str("url").takeIf { it.isNotEmpty() }?.let { url ->
            Button(onClick = {
                clip.setText(AnnotatedString(data)); copied = true
                openUrl(ctx, url)
                flash = tr("The setup text is on your clipboard, and {name} opened in your browser.", "name" to prov.str("name"))
            }) { Text(tr("Open {company}", "company" to company)) }
        }
    }
    flash?.let { Note(it) }
    Note(tr("This screen moves on by itself once your server starts the install."))
    val viaKey = who in SetupFlow.KEY_SETUP && flow.history.lastOrNull() != "host-key"
    if (viaKey) {
        Note(tr("Bought a VPS there already?"))
        TextButton(onClick = { onGo(true) }, contentPadding = PaddingValues(0.dp)) { Text(tr("Let Taskdesk set it up with an API key")) }
    }
    Primary(tr(SetupFlow.screen("manual").primary)) { onGo(false) }
}

@Composable
private fun CommandScreen(texts: JsonObject?, onGo: () -> Unit) {
    val line = texts?.str("line").orEmpty()
    WizardTitle(tr(SetupFlow.screen("command").title), tr("Sign in to your server (SSH, or the browser console of your hosting company) and run this as root. It installs Taskdesk; you watch the progress here."))
    if (line.isEmpty()) Busy(tr("One moment…")) else CodeBox(tr("The command"), line, tr("Copy command"))
    Note(tr("Your server needs Ubuntu 24.04, 4 CPUs and 8 GB memory, and should be used only for Taskdesk. The command works once, for this setup."))
    Note(tr("This screen moves on by itself once your server starts the install."))
    Primary(tr(SetupFlow.screen("command").primary), enabled = line.isNotEmpty(), onClick = onGo)
}

@Composable
private fun AgentScreen(texts: JsonObject?, onGo: () -> Unit) {
    val prompt = texts?.str("prompt").orEmpty()
    WizardTitle(tr(SetupFlow.screen("agent").title), tr("Paste this into Claude Code, Codex or another coding agent. It creates a server or uses one you have, and installs Taskdesk on it."))
    if (prompt.isEmpty()) Busy(tr("One moment…")) else CodeBox(tr("The prompt"), prompt, tr("Copy"))
    Primary(tr(SetupFlow.screen("agent").primary), enabled = prompt.isNotEmpty(), onClick = onGo)
}

/** A text to copy (the command, the prompt) with its heading and a Copy button. */
@Composable
private fun CodeBox(head: String, text: String, copy: String) {
    val p = LocalPalette.current
    val clip = LocalClipboardManager.current
    var copied by remember(text) { mutableStateOf(false) }
    Surface(shape = RoundedCornerShape(12.dp), color = p.bubble, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(head, color = p.ink, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                OutlinedButton(onClick = { clip.setText(AnnotatedString(text)); copied = true }) { Text(if (copied) tr("Copied") else copy) }
            }
            Text(text, color = p.ink, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, maxLines = 12)
        }
    }
}

/** S5: the rent and the install live (setupclaim.cjs `viewOf`), Connect to my server and Start over. */
@Composable
private fun ProgressScreen(model: JsonObject?, v: JsonObject?, end: JsonObject?, company: String, prov: JsonObject?, onStartOver: () -> Unit) {
    val p = LocalPalette.current
    val clip = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    var showText by remember { mutableStateOf(false) }
    val step = model?.str("step").orEmpty()
    val rented = model != null && v == null && (model.bool("creating") || step == "creating" || step == "done")
    val createFailed = model != null && v == null && !model.bool("creating") && step == "failed"
    val endView = end?.obj("view")
    val ended = end != null || (v != null && v.str("phase") in ENDED)
    val failed = v?.str("phase") == "failed" || createFailed
    val canConnect = v?.obj("join") != null && !ended
    val title = when {
        failed -> tr("Something stopped the setup")
        canConnect || v?.str("phase") == "ready" -> tr("Your server is ready")
        ended -> tr((endView ?: v)?.str("title").orEmpty().ifEmpty { "The setup ended" })
        else -> tr(SetupFlow.screen("progress").title)
    }
    val lede = when {
        createFailed -> null
        ended -> (endView ?: v)?.str("body")?.takeIf { it.isNotEmpty() }?.let { tr(it) }
        failed -> tr("Below is where it stopped and what helps.")
        canConnect -> null
        else -> tr("This takes about 10 minutes. You can close the app: it goes on when you open it again.")
    }
    WizardTitle(title, lede)
    if (v != null && !ended) LinearProgressIndicator(progress = { PhoneSetupRules.progress(v) }, modifier = Modifier.fillMaxWidth())
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (rented || createFailed) {
            val name = model?.str("providerName").orEmpty().ifEmpty { company }
            StepRow(if (createFailed) "failed" else if (step == "done") "done" else "running",
                if (step == "done") tr("Server rented at {company}", "company" to name) else tr("Renting the server at {company}", "company" to name),
                model?.takeIf { it.str("busy").isNotEmpty() }?.let { engineText(it, "busy") })
        }
        val steps = v?.objs("steps").orEmpty()
        steps.forEach { s -> StepRow(s.str("status"), tr(s.str("label")), s.str("text").takeIf { it.isNotEmpty() && s.str("status") != "pending" }?.let { tr(it) }) }
        if (steps.isEmpty() && !rented && !createFailed && !ended) StepRow("running", tr("Waiting for your server"), tr("It reports here a minute or two after it started."))
    }
    if (createFailed && model != null) ErrorText(model)
    v?.obj("fix")?.takeIf { !ended }?.let { f ->
        WarnBox {
            Text(tr("Open {ports} in the firewall at {name}. The setup goes on by itself after that. {text}", "ports" to f.str("ports"), "name" to f.str("name"), "text" to tr(f.str("text"))), color = p.ink)
        }
    }
    v?.str("error")?.takeIf { it.isNotEmpty() && !ended }?.let { Text(tr(it), color = p.danger) }
    if (v != null && !ended && PhoneSetupRules.offersCopy(v)) {
        OutlinedButton(onClick = { clip.setText(AnnotatedString(PhoneSetupRules.agentCopy(v))); copied = true }) {
            Text(if (copied) tr("Copied") else tr("Copy for my agent"))
        }
    }
    // The setup text again, for a server made by hand that has not reported yet.
    if (prov != null && !rented && !ended && v?.objs("steps").isNullOrEmpty()) {
        TextButton(onClick = { showText = !showText }, contentPadding = PaddingValues(0.dp)) { Text(if (showText) tr("Hide the setup text") else tr("Show the setup text again")) }
        if (showText) CodeBox(tr("Copy setup text"), prov.str("userData"), tr("Copy"))
    }
    Primary(tr(SetupFlow.screen("progress").primary), enabled = canConnect) { v?.let { PhoneSetup.askJoin(it) } }
    if (failed || ended) TextButton(onClick = onStartOver, modifier = Modifier.fillMaxWidth()) { Text(tr("Start over")) }
}

@Composable
private fun StepRow(status: String, label: String, text: String?) {
    val p = LocalPalette.current
    IconLabel(icon = {
        val kind = when (status) {
            "done" -> StatusKind.DONE
            "running" -> StatusKind.WORKING
            "failed" -> StatusKind.FAILED
            else -> StatusKind.IDLE
        }
        StatusMark(kind, label = when (kind) {
                StatusKind.DONE -> tr("Done")
                StatusKind.WORKING -> tr("Working")
                StatusKind.FAILED -> tr("Failed")
                else -> tr("Open##state")
            })
    }, gap = 10.dp, fill = true) {
        Column {
            Text(label, color = if (status == "pending") p.inkFaint else p.ink)
            text?.let { Text(it, color = p.inkMuted, style = MaterialTheme.typography.bodySmall) }
        }
    }
}

/** J1: the invite link, pasted or scanned (the phone has a camera: PHONE_WHY "invite:scan"), or the short code typed by hand (TypeCode). */
@Composable
private fun InviteScreen(joining: Boolean, joinError: String?, onPair: (String) -> Boolean) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val clip = LocalClipboardManager.current
    var code by rememberSaveable { mutableStateOf("") }
    var bad by remember { mutableStateOf(false) }
    var scanning by remember { mutableStateOf(false) }
    var allowed by remember { mutableStateOf(cameraAllowed(ctx)) }
    var denied by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> allowed = ok; denied = !ok; if (!ok) scanning = false }
    fun connect(text: String) { bad = !onPair(text.trim()) }
    WizardTitle(tr(SetupFlow.screen("invite").title), tr("Paste the invite link from your server."))
    if (joining) {
        ShimmerText(tr("Connecting to your server…"))
    }
    joinError?.let { Text(it, color = p.danger) }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = code, onValueChange = { code = it; bad = false }, singleLine = true, modifier = Modifier.weight(1f),
            label = { Text(tr("Invite link")) }, placeholder = { Text("taskdesk://join?…") }, // i18n-ignore: a link's form
            isError = bad, supportingText = { if (bad) Text(tr("Not a Taskdesk code.")) },
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false), enabled = !joining,
        )
        OutlinedButton(onClick = { code = clip.getText()?.text?.trim().orEmpty(); bad = false }, enabled = !joining) { Text(tr("Paste")) }
    }
    if (hasCamera(ctx)) {
        if (scanning && allowed) {
            Box(Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(16.dp))) {
                QrScanner(onCode = { c -> if (!joining) { if (onPair(c)) scanning = false else bad = true } }, modifier = Modifier.fillMaxSize())
            }
            TextButton(onClick = { scanning = false }) { Text(tr("Hide")) }
        } else OutlinedButton(onClick = { scanning = true; if (!allowed) ask.launch(Manifest.permission.CAMERA) }, enabled = !joining) { Text(tr("Scan the QR code")) }
        if (denied) Note(tr("Taskdesk may not use the camera, so it cannot scan the code. Allow it, or type the code below."))
    }
    // The server's address and the short code under the QR code (Add phone), when neither scan nor paste works.
    var typing by rememberSaveable { mutableStateOf(false) }
    TextButton(onClick = { typing = !typing }, enabled = !joining) { Text(if (typing) tr("Hide") else tr("Type the code instead")) }
    if (typing) dev.taskdesk.mobile.ui.TypeCode(enabled = !joining, onPair = onPair)
    Note(tr("Where to find it: on a computer that already uses this server, open Settings › Environments › Taskdesk network › Add a computer. Or ask the person who set it up. On the server itself, {cmd} makes a new one.", "cmd" to "sudo taskdesk-join"))
    Primary(if (joining) tr("Connecting…") else tr(SetupFlow.screen("invite").primary), enabled = code.isNotBlank(), busy = joining) { connect(code) }
}

/** One choice of a list: a radio row with its title, a line under it and maybe a badge. */
@Composable
internal fun Choice(on: Boolean, title: String, sub: String?, badge: String? = null, enabled: Boolean = true, onPick: () -> Unit) {
    val p = LocalPalette.current
    Surface(
        shape = RoundedCornerShape(12.dp), color = p.surface,
        border = BorderStroke(if (on) 2.dp else 1.dp, if (on) p.ink else p.line),
        modifier = Modifier.fillMaxWidth().selectable(selected = on, enabled = enabled, role = Role.RadioButton, onClick = onPick),
    ) {
        Row(Modifier.padding(horizontal = 8.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            RadioButton(selected = on, onClick = null, enabled = enabled)
            Column(Modifier.padding(start = 8.dp).weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(title, color = if (enabled) p.ink else p.inkFaint, fontWeight = FontWeight.Medium)
                    badge?.let {
                        Surface(shape = RoundedCornerShape(50), color = p.bubble) {
                            Text(it, style = MaterialTheme.typography.labelSmall, color = p.ink, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
                        }
                    }
                }
                if (!sub.isNullOrEmpty()) Text(sub, color = p.inkFaint, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

@Composable
internal fun Busy(text: String) {
    ShimmerText(text)
}

@Composable
private fun ErrorText(m: JsonObject) {
    if (m.str("error").isNotEmpty()) Text(engineText(m, "error"), color = LocalPalette.current.danger)
}

@Composable
internal fun WarnBox(content: @Composable ColumnScope.() -> Unit) {
    val p = LocalPalette.current
    Surface(shape = RoundedCornerShape(12.dp), color = p.warn.copy(alpha = 0.12f), border = BorderStroke(1.dp, p.warn.copy(alpha = 0.5f)), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) { content() }
    }
}

/** A provider's page (key, console, buy) in the phone's browser. */
internal fun openUrl(ctx: Context, url: String) {
    if (!PhoneSetupRules.httpsOnly(url)) return
    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

/** An engine text in the app's language: its key with {marks} and values (PhoneSetupRules.engineKey) through `tr`. */
internal fun engineText(m: JsonObject, field: String): String {
    val (key, vars) = PhoneSetupRules.engineKey(m, field)
    return if (key.isEmpty()) "" else tr(key, *vars)
}
