package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.AccountUsage
import dev.taskdesk.mobile.api.KitConnector
import dev.taskdesk.mobile.api.LoginCatalogItem
import dev.taskdesk.mobile.api.LoginBroken
import dev.taskdesk.mobile.api.LoginConnector
import dev.taskdesk.mobile.api.LoginSecret
import dev.taskdesk.mobile.api.LoginsPage
import dev.taskdesk.mobile.api.PersonItem
import dev.taskdesk.mobile.api.TaskItem

/**
 * Settings › Connectors (server/logins.ts): the rules of the iPhone's LoginsView.swift, written again here.
 * Everything your agents use on the server, grouped by how it signs in, and the one action that fixes each row.
 */
object ConnectorRules {
    /** A group of the page: its id (LoginConnector.group), title and one line of what it is. */
    data class Group(val id: String, val title: String, val about: String)

    /** In the app's language (a getter: it follows a change). */
    val groups get() = listOf(
        Group("login", tr("Browser logins"), tr("You signed in once in the browser; the server renews the login by itself. When one breaks: Sign in again.")),
        Group("key", tr("API keys"), tr("Sign in with a key you made at the service. When it expires or was revoked: Replace key, with a new one from the service.")),
        Group("account", tr("Google and Microsoft accounts"), tr("The connector keeps the account's sign-in on the server. When it runs out, an agent signs in again and sends you the link.")),
        Group("server", tr("Without sign-in"), tr("Run on the server and need no login.")),
    )

    /** What a button does: sign a connector in again, or store a new value for a key (`add`: it is not stored yet). */
    sealed class Action(val label: String) {
        class SignIn(val name: String) : Action(tr("Sign in again"))
        /** GitHub's own sign-in (git, gh and the github connector), with a one-time code typed on github.com. */
        object GithubSignIn : Action(tr("Sign in to GitHub"))
        /** A Microsoft account: the server gets a code, the page shows it with Microsoft's page (POST /api/logins/device). */
        class CodeSignIn(val name: String) : Action(tr("Sign in again on the server"))
        /** Check (the web's): the connector's handshake, then each key it uses where a check is known. */
        class Check(val name: String) : Action(tr("Check"))
        /** Level: opens the choice of the levels it can have. */
        class Level(val name: String, now: String) : Action(tr("Level: {level}", "level" to tr(levelText(now))))
        class Key(val secret: LoginSecret, label: String, val add: Boolean = false) : Action(label)
        /** Remove it from the server, after a confirmation (web: the second click). */
        class Remove(val name: String) : Action(tr("Remove"))
    }

    fun keysOf(c: LoginConnector): List<String> = c.keys.orEmpty()
    fun stored(id: String, page: LoginsPage): LoginSecret? = page.secrets.firstOrNull { it.id == id }
    fun keyName(id: String): String = id.removePrefix("taskdesk/")

    /** A key the connector needs that is not stored yet: "Add key" stores it under that name. */
    fun missingSecret(id: String): LoginSecret {
        val parts = id.split('/', limit = 2)
        return LoginSecret(service = if (parts.size == 2) parts[0] else "taskdesk", name = parts.last())
    }

    /** Keys no "API keys" connector shows already: the "Other keys" section. */
    fun otherKeys(page: LoginsPage): List<LoginSecret> {
        val shown = page.connectors.filter { it.group == "key" }.flatMap { it.keys.orEmpty() }.toSet()
        return page.secrets.filter { it.id !in shown }
    }

    fun isBad(c: LoginConnector, page: LoginsPage): Boolean =
        !c.ok || page.broken.any { it.id == "connector:${c.name}" } || keysOf(c).any { stored(it, page)?.check?.ok == false }

    /** Taskdesk's own key to the connectors: listed, never replaced from the phone. */
    fun isGateway(s: LoginSecret): Boolean = s.service == "taskdesk" && s.name == "TASKDESK_KIT_GATEWAY_TOKEN"

    /** The one button that fixes a broken item, right in "Needs you". */
    fun fix(b: LoginBroken, page: LoginsPage): Action? {
        if (b.kind == "secret") return page.secrets.firstOrNull { "secret:${it.id}" == b.id }?.let { Action.Key(it, tr("Replace")) }
        val c = page.connectors.firstOrNull { "connector:${it.name}" == b.id } ?: return null
        if (c.codeLogin) return Action.CodeSignIn(c.name)
        if (c.canLogin) return signIn(c)
        keysOf(c).firstOrNull { stored(it, page) == null }?.let { return Action.Key(missingSecret(it), tr("Add key"), add = true) }
        return keysOf(c).firstNotNullOfOrNull { stored(it, page) }?.let { Action.Key(it, tr("Replace")) }
    }

    /** GitHub's row (web/Logins.tsx `isGithub`): its sign-in is GitHub's own, never the connector's browser login. */
    fun isGithub(c: LoginConnector): Boolean = c.name == "github" && c.kind == "login"
    private fun signIn(c: LoginConnector): Action = if (isGithub(c)) Action.GithubSignIn else Action.SignIn(c.name)

    /** A connector's levels, in the web's order (web/Logins.tsx `LEVELS`) and words. */
    val LEVELS = listOf("free", "approval", "never")
    fun levelText(l: String): String = when (l) { "free" -> "Fills at once"; "approval" -> "Asks you"; else -> "Never for agents" }

    /** Toward "Fills at once": agents get it with less asking, so the phone asks for fingerprint or face first. */
    fun loosens(from: String, to: String): Boolean {
        val rank = mapOf("never" to 0, "approval" to 1, "free" to 2)
        return (rank[to] ?: 0) > (rank[from] ?: 0)
    }

    /** Check, Level and Remove, in every connector's menu (a phone-held account has no check and is removed in its own
     *  section: it lives on the phone). */
    fun moreActions(c: LoginConnector): List<Action> =
        (if (c.group != "protected") listOf<Action>(Action.Check(c.name)) else emptyList()) +
            (if (c.levelChoices.size > 1) listOf<Action>(Action.Level(c.name, c.levelNow)) else emptyList()) +
            (if (c.group != "protected") listOf<Action>(Action.Remove(c.name)) else emptyList())

    /** Connect a service, as the web's Connect (web/Logins.tsx `connect`): a browser login or a service without sign-in
     *  is added at once; a key, an own OAuth app or an account needs more than a tap, so a Taskdesk task does it. */
    fun connectsAtOnce(e: LoginCatalogItem): Boolean = (e.how == "login" || e.how == "none") && e.add.isNotBlank()

    /** A pasted connector address: Search adds it at once (the web's search box). */
    fun isUrl(text: String): Boolean = Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(text.trim())

    /** The name the kit gave a service just added: its id, else the one new name. */
    fun addedName(id: String, before: List<String>, after: List<String>): String? =
        if (id in after) id else after.firstOrNull { it !in before }

    /** What a connector still needs right after Add (web/Logins.tsx `afterAdd`). */
    sealed class Next {
        /** A key: the key field opens for it. */
        data class Key(val name: String) : Next()
        /** Something the phone cannot give (a program on the server): named in the note. */
        data class Waits(val what: List<String>) : Next()
        /** A browser login not signed in yet: the sign-in opens. */
        object SignIn : Next()
        object Connected : Next()
    }

    fun afterAdd(kc: KitConnector?): Next {
        kc?.waitsFor?.firstOrNull { Regex("^[A-Z][A-Z0-9_]*$").matches(it) }?.let { return Next.Key(it) }
        if (!kc?.waitsFor.isNullOrEmpty()) return Next.Waits(kc!!.waitsFor)
        if (kc?.kind == "login" && kc.signedIn != true) return Next.SignIn
        return Next.Connected
    }

    /** The note after a check, in the web's words: the key checks' results, else what the connector's start says. */
    fun checkNote(c: LoginConnector, keyResults: List<String>): String {
        val what = when {
            keyResults.isNotEmpty() -> keyResults.joinToString("; ")
            c.group == "login" -> tr("the service accepted the sign-in")
            c.group == "account" -> tr("it starts; the account itself is only reached when an agent uses it")
            keysOf(c).isNotEmpty() -> tr("it starts; there is no check for its key")
            else -> tr("it starts")
        }
        return "${c.name}: $what."
    }

    /** The note after a level change. */
    fun levelNote(name: String, level: String, pending: Boolean): String = when {
        pending -> tr("Approve on your phone or computer: {name} goes back to “Fills at once” then.", "name" to name)
        level == "never" -> tr("{name} is turned off for agents. Chats get it again once you set another level.", "name" to name)
        else -> tr("{name}: {level}. Chats get it from their next turn.", "name" to name, "level" to tr(levelText(level)))
    }

    /** A connector row's actions: the button itself when there is one clear action, else a menu (⋯). */
    data class RowActions(val primary: Action?, val menu: List<Action>)

    fun rowActions(c: LoginConnector, page: LoginsPage): RowActions {
        val keys = if (c.group == "key") keysOf(c) else emptyList()
        if (c.codeLogin) return RowActions(Action.CodeSignIn(c.name), emptyList())
        if (!c.canLogin && keys.isEmpty()) return RowActions(null, emptyList())
        val keyActions = keys.map { k ->
            val s = stored(k, page)
            Action.Key(s ?: missingSecret(k), if (keys.size > 1) tr("Replace {name}", "name" to keyName(k)) else tr("Replace key"), add = s == null)
        }
        return when {
            keys.isEmpty() -> RowActions(signIn(c), emptyList())
            !c.canLogin && keys.size == 1 -> RowActions(keyActions[0], emptyList())
            isBad(c, page) && c.canLogin -> RowActions(signIn(c), keyActions)
            else -> RowActions(null, (if (c.canLogin) listOf<Action>(signIn(c)) else emptyList()) + keyActions)
        }
    }

    /** The line under a connector. `ago`: an ISO time as "5 minutes ago". */
    fun sub(c: LoginConnector, page: LoginsPage, ago: (String) -> String): String {
        page.broken.firstOrNull { it.id == "connector:${c.name}" }?.let { if (c.ok) return it.reason }
        when (c.state) {
            "error" -> return tr("Sign-in broken: {error}", "error" to (c.error?.replaceFirst(Regex("^[^:]*: "), "") ?: tr("the last renewal failed")))
            "expired" -> return tr("Sign-in expired")
            "needs-login" -> return tr("Not signed in on the server")
        }
        return when (c.group) {
            "login" -> c.refreshedAt?.let { tr("Renews itself · renewed {ago}", "ago" to ago(it)) } ?: tr("Logged in · renews itself")
            "key" -> {
                val keys = keysOf(c)
                if (keys.isEmpty()) tr("Uses a key") else keys.joinToString(", ") { k ->
                    val s = stored(k, page) ?: return@joinToString tr("{name}: missing", "name" to keyName(k))
                    val ch = s.check
                    val ok = ch?.ok ?: return@joinToString keyName(k)
                    if (ok) tr("{name} · works {ago}", "name" to keyName(k), "ago" to ago(ch.at)) else tr("{name} · failed {ago}", "name" to keyName(k), "ago" to ago(ch.at))
                }
            }
            "account" -> c.email ?: tr("Account on the server")
            else -> tr("Runs on the server")
        }
    }

    /** The line under a stored key. */
    fun sub(s: LoginSecret, ago: (String) -> String): String {
        val stored = s.updatedAt?.let { tr("Stored {ago}", "ago" to ago(it)) } ?: tr("Stored")
        val c = s.check ?: return stored
        val r = when (c.ok) { true -> tr("works"); false -> c.detail?.let { tr("failed ({detail})", "detail" to it) } ?: tr("failed"); null -> tr("not checked") }
        return tr("{stored} · checked {ago}: {result}", "stored" to stored, "ago" to ago(c.at), "result" to r)
    }

    /** The note after a key was replaced. */
    fun replacedNote(s: LoginSecret, ok: Boolean?, detail: String?): String =
        when (ok) {
            true -> tr("{key} replaced and checked: works.", "key" to s.label)
            false -> tr("{key} replaced, but the check failed: {detail}", "key" to s.label, "detail" to detail.orEmpty())
            null -> tr("{key} replaced.", "key" to s.label)
        }

    /** The note after the sign-in page sent the browser back (taskdesk://logins?connectorLogin=…&ok=1 or &error=…). */
    fun returnNote(name: String, ok: Boolean, error: String?): String =
        if (ok) tr("{name}: signed in again. Your chats use it from their next turn.", "name" to name)
        else "$name: ${error?.takeIf { it.isNotBlank() } ?: tr("the sign-in did not finish")}"
}

/** The account switcher (the iPhone's AccountSwitchView): which accounts it lists and what each one offers. */
object AccountRules {
    /** The accounts this person may use, in the server's order. */
    fun shown(list: List<AccountUsage>): List<AccountUsage> =
        list.filter { it.mayUse != false }.sortedBy { it.rank ?: Int.MAX_VALUE }

    private fun rejected(a: AccountUsage) = a.effectiveState().let { it == "rejected" || it == "no-token" }

    /** "Use this account": every account but the one in use and one whose login Claude refused. */
    fun canUse(a: AccountUsage): Boolean = a.active != true && !rejected(a)

    /** "Sign in again" (Taskdesk's automatic re-login): a known account whose login Claude refused. */
    fun canRelogin(a: AccountUsage): Boolean = a.id != null && rejected(a)


    fun lede(login: Boolean): String =
        if (login) tr("The Claude login expired. Sign it in again or use another account, then reply to go on.")
        else tr("The Claude account hit its usage limit. Use another account and the chat goes on.")

    /** The chat's row of a task that waits on a limit (pending "limit"), with its button. */
    fun limitRow(login: Boolean, noModel: Boolean = false, failed: String? = null, removed: String? = null): Pair<String, String> =
        if (noModel) tr("No AI model is connected yet. Connect one, then reply to go on.") to tr("Connect a model")
        else if (login) tr("Claude login expired.") to tr("Sign in again")
        else if (removed != null) tr("{provider} was removed. Pick another model to go on.", "provider" to removed) to tr("Switch account")
        else if (failed != null) tr("{provider} could not finish the turn. Taskdesk goes on when another subscription has room.", "provider" to failed) to tr("Switch account")
        else tr("The Claude account hit its usage limit. Switch the account and the chat goes on.") to tr("Switch account")
}

/** The people on a shared server (GET /api/people): owner and author names, as the iPhone's Store does. */
object PeopleRules {
    /** A person's name by id; a person the server does not list: the id with a capital letter. */
    fun name(id: String, people: Map<String, PersonItem>): String =
        people[id]?.name ?: id.replaceFirstChar { it.uppercase() }

    /** Whose badge a task row shows: every owner's while Everyone is picked (Bots have their own glyph), else a
     *  teammate's task only. The web's rule (App.tsx, the row's `srow-own`) and the iPhone's `Store.rowOwner`. */
    fun rowOwner(t: TaskItem, v: Viewer, people: Map<String, PersonItem>, everyone: Boolean): PersonItem? {
        val o = t.owner ?: return null
        if (!v.multiplayer) return null
        if (everyone && t.bot == null) return people[o] ?: PersonItem(o, name(o, people))
        return teammate(t, v, people)
    }

    /** The owner of a teammate's task (null for my own tasks and in single-user Taskdesk). */
    fun teammate(t: TaskItem, v: Viewer, people: Map<String, PersonItem>): PersonItem? {
        val o = t.owner ?: return null
        if (!v.multiplayer || o == v.person) return null
        return people[o] ?: PersonItem(o, name(o, people))
    }
}
