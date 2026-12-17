package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.CatalogEntry
import dev.taskdesk.mobile.api.ProviderStub
import dev.taskdesk.mobile.api.ProviderUsage

/**
 * Pure rules of the add-provider wizard (web/providerwizard.ts) and a provider card's ⋯ menu (web/ModelsPage.tsx),
 * tested in ProviderWizardRulesTest.kt.
 */
object ProviderWizard {
    enum class Step { PROVIDER, IDENTITY, CONFIG, SIGNIN }

    enum class FieldType { URL, KEY_NAME, LIST, SELECT }

    data class FieldOption(val value: String, val label: String)

    data class Field(
        val id: String,
        val label: String,
        val type: FieldType,
        val placeholder: String = "",
        val optional: Boolean = false,
        val initial: String? = null,
        val hint: String? = null,
        val options: List<FieldOption> = emptyList(),
        val showIfField: String? = null,
        val showIfValue: String? = null,
    )

    val MAIN_KINDS = listOf("claude", "codex", "antigravity", "openrouter", "ollama", "lmstudio", "anthropic")

    fun followsSignIn(kind: String): Boolean = kind == "codex" || kind == "antigravity"

    fun visibleEntries(entries: List<CatalogEntry>, more: Boolean, query: String): List<CatalogEntry> {
        if (SearchMatch.terms(query).isEmpty()) return entries.filter { more || it.kind in MAIN_KINDS }
        return SearchMatch.rank(entries, query) { e -> listOf(tr(e.label), e.label, e.hint, e.vendor, e.agent ?: e.kind) }
    }

    fun moreCount(entries: List<CatalogEntry>): Int = entries.count { it.kind !in MAIN_KINDS }

    fun fieldsOf(kind: String): List<Field> {
        fun models(placeholder: String, local: Boolean = false) = Field(
            id = "models",
            label = tr("Favourite models"),
            type = FieldType.LIST,
            placeholder = placeholder,
            optional = true,
            hint = if (local) tr("Installed models show by themselves.") else tr("You can also type any id in the model picker."),
        )
        return when (kind) {
            "openrouter" -> listOf(models("qwen/qwen3-coder moonshotai/kimi-k2"))
            "ollama" -> listOf(
                Field("baseUrl", tr("Address"), FieldType.URL, placeholder = "http://127.0.0.1:11434", initial = "http://127.0.0.1:11434"), // i18n-ignore: field id
                models("qwen3:8b", local = true),
            )
            "lmstudio" -> listOf(
                Field("baseUrl", tr("Address"), FieldType.URL, placeholder = "http://127.0.0.1:1234", initial = "http://127.0.0.1:1234"), // i18n-ignore: field id
                models("qwen/qwen3-8b", local = true),
            )
            "anthropic" -> listOf(
                Field("baseUrl", tr("Address"), FieldType.URL, placeholder = "https://…", hint = tr("An Anthropic-compatible API: a LiteLLM proxy, a gateway, the Anthropic API.")), // i18n-ignore: field id
                Field(
                    "auth",
                    tr("Key"),
                    FieldType.SELECT,
                    initial = "key",
                    options = listOf(FieldOption("key", tr("API key")), FieldOption("none", tr("No key (keyless server)"))),
                ),
                Field("key", tr("Key name"), FieldType.KEY_NAME, placeholder = "MY_GATEWAY_KEY", optional = true, hint = tr("Empty: a name from the address."), showIfField = "auth", showIfValue = "key"), // i18n-ignore: placeholder
                models("model-id"),
            )
            else -> emptyList()
        }
    }

    fun initialValues(kind: String): Map<String, String> =
        fieldsOf(kind).mapNotNull { f -> f.initial?.let { f.id to it } }.toMap()

    fun fieldShown(f: Field, values: Map<String, String>): Boolean =
        f.showIfField == null || (values[f.showIfField] ?: "") == (f.showIfValue ?: "")

    private val LOCAL_URL = Regex("""^http://(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(/.*)?$""")
    private val HTTPS_URL = Regex("""^https://[^\s/]+(/\S*)?$""")
    private val KEY_NAME = Regex("""^[A-Z][A-Z0-9_]{1,63}$""")

    fun fieldProblem(kind: String, field: Field, values: Map<String, String>): String? {
        if (!fieldShown(field, values)) return null
        val v = (values[field.id] ?: "").trim()
        if (v.isEmpty()) {
            if (field.optional) return null
            return if (field.type == FieldType.URL) tr("Give the address.") else tr("Fill this in.")
        }
        if (field.type == FieldType.URL) {
            val isLocal = LOCAL_URL.matches(v)
            val isHttps = HTTPS_URL.matches(v)
            if ((kind == "ollama" || kind == "lmstudio") && !isLocal) {
                return tr("Local models need an address on this computer (http://127.0.0.1:port).")
            }
            if (!isHttps && !isLocal) {
                return tr("Give the address: https://… (or http://127.0.0.1:port for a proxy on this computer).")
            }
        }
        if (field.type == FieldType.KEY_NAME && !KEY_NAME.matches(v)) {
            return tr("A key name is upper case: letters, digits and _.")
        }
        return null
    }

    fun configProblems(kind: String, values: Map<String, String>): List<String> =
        fieldsOf(kind).mapNotNull { fieldProblem(kind, it, values) }

    fun stepsOf(entry: CatalogEntry): List<Step> {
        if (entry.kind == "claude") return listOf(Step.PROVIDER, Step.SIGNIN)
        return buildList {
            add(Step.PROVIDER)
            add(if (fieldsOf(entry.kind).isEmpty()) Step.IDENTITY else Step.CONFIG)
            add(Step.SIGNIN)
        }
    }

    fun nextStep(entry: CatalogEntry, at: Step): Step? {
        val s = stepsOf(entry)
        val i = s.indexOf(at)
        return if (i >= 0 && i + 1 < s.size) s[i + 1] else null
    }

    fun prevStep(entry: CatalogEntry, at: Step): Step? {
        val s = stepsOf(entry)
        val i = s.indexOf(at)
        return if (i > 0) s[i - 1] else null
    }

    fun existingOf(entry: CatalogEntry, existing: List<ProviderStub>): List<ProviderStub> =
        existing.filter { p -> p.kind == entry.kind && (entry.kind != "acp" || p.agent == entry.agent) && p.id != "claude" }

    fun reuses(entry: CatalogEntry, existing: List<ProviderStub>): Boolean =
        !entry.multi && entry.kind != "claude" && existingOf(entry, existing).isNotEmpty()

    fun parseModels(raw: String): List<String> =
        raw.split(Regex("[\\s,]+")).filter { it.isNotEmpty() }

    fun addBody(entry: CatalogEntry, email: String, values: Map<String, String>): Map<String, Any?> {
        val fields = fieldsOf(entry.kind)
        fun has(id: String) = fields.any { it.id == id && fieldShown(it, values) }
        val out = mutableMapOf<String, Any?>("kind" to entry.kind)
        if (!entry.agent.isNullOrEmpty()) out["agent"] = entry.agent
        val trimmed = email.trim()
        if (trimmed.isNotEmpty()) out["email"] = trimmed
        if (has("baseUrl")) out["baseUrl"] = (values["baseUrl"] ?: "").trim()
        if (entry.kind == "anthropic") {
            if (values["auth"] == "none") {
                out["keyless"] = true
            } else {
                val k = (values["key"] ?: "").trim()
                if (k.isNotEmpty()) out["key"] = k
            }
        }
        if (has("models")) {
            val list = parseModels(values["models"] ?: "")
            if (list.isNotEmpty()) out["models"] = list
        }
        return out
    }
}

object ProviderMenu {
    sealed class Item {
        data object Sharing : Item()
        data class MoveUp(val disabled: Boolean) : Item()
        data class MoveDown(val disabled: Boolean) : Item()
        data class Email(val current: String?, val editable: Boolean) : Item()
        data class PreferGrant(val grantId: String, val label: String) : Item()
        data class SignIn(val label: String) : Item()
        data object Edit : Item()
        data class Key(val replace: Boolean) : Item()
        data object Remove : Item()
        /** An account row: put it first in my order (POST /api/providers/<agent>/account-order). */
        data object UseFirst : Item()
        /** An account row: sign in one more account of its agent (the add-provider flow with the same kind: codex-N). */
        data object AddAccount : Item()
        /** An account row while it is limited or at its cap: check it again now (POST /api/providers/<id>/check). */
        data object CheckAgain : Item()
        /** An account row: its usage cap, like a Claude account's (POST /api/providers/<id>/cap); [cap] its text now. */
        data class Cap(val cap: String) : Item()
    }

    fun canEdit(v: AccountMenu.Viewer): Boolean = !v.multiplayer || v.admin

    fun eligible(g: ProviderUsage.AccountGrant, me: String?): Boolean =
        (me != null && g.owner == me) || "*" in g.sharedWith || (me != null && me in g.sharedWith)

    fun preferOrder(p: ProviderUsage, grantId: String, me: String?): List<String> {
        val granted = p.accountGrants.orEmpty().filter { eligible(it, me) }.map { it.id }.toSet()
        val others = p.accountOrder.orEmpty().filter { it != grantId && it in granted }
        return listOf(grantId) + others
    }

    /** The order that puts [first] (an account id, or on a shared server a grant id) first among the agent's accounts:
     *  then my saved order (only ids the server still takes), then the other accounts. One provider per agent. */
    fun useFirstOrder(agent: ProviderUsage, first: String, me: String?): List<String> {
        val members = agent.accountList.ifEmpty { listOf(agent) }
        val ids = if (agent.accountList.isEmpty()) emptyList() else members.map { it.id }
        val valid = (ids + members.flatMap { m -> m.accountGrants.orEmpty().filter { eligible(it, me) }.map { it.id } }).toSet()
        val out = mutableListOf(first)
        for (id in agent.accountOrder.orEmpty() + ids) if (id != first && id in valid && id !in out) out += id
        return out
    }

    /** The menu of one account row (web ProviderAccounts.tsx; [pos] its place in my order among the agent's
     *  `accountRows`): Move up, Move down and Use first (with more than one account), Account email, Sign in / Sign in
     *  again, then what the agent's card had (Add account, Edit, Replace / Enter key), Sharing, Use … first (a shared
     *  server's grants), Remove. There is no card of the agent: every account carries the agent's items. */
    fun accountItems(a: ProviderUsage, pos: Int, agent: ProviderUsage, viewer: AccountMenu.Viewer, adds: Boolean = false, inUse: Boolean? = null, personName: (String) -> String): List<Item> {
        val count = agent.accountRows.size
        val base = items(a, emptyList(), viewer, order = agent.accountOrder, adds = adds, personName = personName)
        val out = mutableListOf<Item>()
        if (count > 1) {
            out += Item.MoveUp(disabled = pos == 0)
            out += Item.MoveDown(disabled = pos == count - 1)
            if (inUse == null && pos > 0) out += Item.UseFirst
        }
        // "Use for new chats" on every ready account but the one in use, like the web (web/inuse.ts).
        if (inUse == false && a.ready && SettingsRules.limit(a) == null && SettingsRules.capHit(a) == null) out += Item.UseFirst
        out += base.filterIsInstance<Item.Email>()
        out += base.filterIsInstance<Item.SignIn>()
        out += base.filter { it == Item.AddAccount || it == Item.Edit }
        out += base.filterIsInstance<Item.Key>()
        out += base.filter { it == Item.Sharing }
        out += base.filterIsInstance<Item.PreferGrant>()
        // Like a Claude account: Check again while it is skipped (limited or at its cap), and its usage cap.
        if (managesAccount(a, viewer)) {
            if (a.ready && (SettingsRules.limit(a) != null || SettingsRules.capHit(a) != null)) out += Item.CheckAgain
            out += Item.Cap(AccountMenu.capText(a.cap))
        }
        out += base.filter { it == Item.Remove }
        return out
    }

    /** Who may change an account's usage cap and check it again (web ModelsPage.tsx `managesAccount`): on a single
     *  computer always, on a shared server an admin or the person whose sign-in it is (one of its grants is theirs). */
    fun managesAccount(a: ProviderUsage, v: AccountMenu.Viewer): Boolean =
        !v.multiplayer || v.admin || (a.sharedFrom == null && a.accountGrants.orEmpty().any { v.me != null && it.owner == v.me })

    /** An account row's second line, like a Claude account's: the plan and the usage cap. */
    fun accountSub(a: ProviderUsage): String {
        val c = AccountMenu.capText(a.cap)
        return listOfNotNull(a.plan?.takeIf { it.isNotBlank() }, c.takeIf { it.isNotEmpty() }?.let { tr("Usage cap ({cap})", "cap" to it) }).joinToString(" · ")
    }

    fun items(
        p: ProviderUsage,
        vendorSubs: List<String>,
        viewer: AccountMenu.Viewer,
        order: List<String>? = null,
        adds: Boolean = false,
        /** A provider card without account rows: whether it is the one new tasks take (null: not known). */
        inUse: Boolean? = null,
        personName: (String) -> String,
    ): List<Item> {
        val out = mutableListOf<Item>()
        // "Use for new chats" on a ready card that is not in use, like the web.
        if (inUse == false && p.ready && SettingsRules.limit(p) == null && SettingsRules.capHit(p) == null) out += Item.UseFirst
        val grants = p.accountGrants.orEmpty()
        if (viewer.admin && grants.isNotEmpty()) out += Item.Sharing
        val pos = vendorSubs.indexOf(p.id)
        if (pos >= 0 && vendorSubs.size > 1) {
            out += Item.MoveUp(disabled = pos == 0)
            out += Item.MoveDown(disabled = pos == vendorSubs.lastIndex)
        }
        val emailEditable = p.emailReported != true && p.sharedFrom == null
        if (!p.email.isNullOrEmpty()) {
            out += Item.Email(p.email, emailEditable)
        } else if (emailEditable) {
            out += Item.Email(null, true)
        }
        if (grants.size > 1) {
            val first = (order ?: p.accountOrder)?.firstOrNull()
            for (g in grants) {
                if (eligible(g, viewer.me) && g.id != first) {
                    val who = g.email?.takeIf { it.isNotEmpty() } ?: personName(g.source)
                    out += Item.PreferGrant(g.id, who)
                }
            }
        }
        if (ProviderWizard.followsSignIn(p.kind) && p.signIn != null) {
            val text = if (p.ready) tr("Sign in again") else tr("Sign in with {with}", "with" to p.signIn)
            out += Item.SignIn(text)
        }
        if (adds && ProviderUsage.takesAccounts(p.kind)) out += Item.AddAccount
        if (canEdit(viewer)) out += Item.Edit
        if (p.key != null) out += Item.Key(replace = p.ready)
        if (canEdit(viewer)) out += Item.Remove
        return out
    }

    fun label(item: Item): String = when (item) {
        Item.Sharing -> tr("Sharing")
        is Item.MoveUp -> tr("Move up")
        is Item.MoveDown -> tr("Move down")
        is Item.Email -> if (!item.current.isNullOrEmpty()) tr("Account: {email}", "email" to item.current) else tr("Account email")
        is Item.PreferGrant -> tr("Use {name} first", "name" to item.label)
        is Item.SignIn -> item.label
        Item.Edit -> tr("Edit")
        is Item.Key -> if (item.replace) tr("Replace key") else tr("Enter key")
        Item.Remove -> tr("Remove")
        Item.UseFirst -> tr("Use for new chats")
        Item.AddAccount -> tr("Add account")
        Item.CheckAgain -> tr("Check again")
        is Item.Cap -> if (item.cap.isEmpty()) tr("Usage cap") else tr("Usage cap ({cap})", "cap" to item.cap)
    }

    fun editBody(baseUrl: String, key: String, keyless: Boolean, models: String, provider: ProviderUsage): Map<String, Any?> =
        editBody(baseUrl, key, keyless, ProviderWizard.parseModels(models), provider)

    fun editBody(baseUrl: String, key: String, keyless: Boolean, models: List<String>, provider: ProviderUsage): Map<String, Any?> {
        val out = mutableMapOf<String, Any?>("models" to models)
        if (provider.editableUrl == true) out["baseUrl"] = baseUrl.trim()
        if (provider.kind == "anthropic") {
            out["keyless"] = keyless
            val trimmedKey = key.trim()
            if (!keyless && trimmedKey != (provider.key ?: "")) out["key"] = trimmedKey
        }
        return out
    }
}

/** Pure rules for editing a provider's pinned models (mirrors web/providermodels.ts). */
object ProviderModels {
    data class Option(val id: String, val label: String, val selected: Boolean)

    private val CUSTOM_ID = Regex("^[A-Za-z0-9_.:/@-]+$")

    fun isValidId(raw: String): Boolean {
        val s = raw.trim()
        return s.isNotEmpty() && CUSTOM_ID.matches(s)
    }

    fun label(id: String, catalog: List<dev.taskdesk.mobile.api.Model>): String {
        val m = catalog.firstOrNull { it.id == id }
        val l = m?.label?.trim()
        return if (!l.isNullOrEmpty()) l else id
    }

    fun toggle(selected: List<String>, id: String): List<String> {
        val trimmed = id.trim()
        if (trimmed.isEmpty()) return selected
        return if (trimmed in selected) selected.filter { it != trimmed } else selected + trimmed
    }

    fun move(selected: List<String>, index: Int, delta: Int): List<String> {
        val to = index + delta
        if (index !in selected.indices || to !in selected.indices) return selected
        val next = selected.toMutableList()
        val tmp = next[index]
        next[index] = next[to]
        next[to] = tmp
        return next
    }

    fun addCustom(selected: List<String>, raw: String): List<String> {
        val id = raw.trim()
        if (!isValidId(id) || id in selected) return selected
        return selected + id
    }

    fun customCandidate(query: String, catalog: List<dev.taskdesk.mobile.api.Model>, selected: List<String>): String? {
        val raw = query.trim()
        if (!isValidId(raw) || raw in selected || catalog.any { it.id == raw }) return null
        return raw
    }

    fun filter(
        catalog: List<dev.taskdesk.mobile.api.Model>,
        selected: List<String>,
        query: String,
        limit: Int = 60,
    ): List<Option> {
        val picked = selected.toSet()
        val items = catalog.filter { it.id.trim().isNotEmpty() }
        val options = items.map { m -> Option(m.id, m.label?.trim().takeUnless { it.isNullOrEmpty() } ?: m.id, m.id in picked) }
        if (SearchMatch.terms(query).isEmpty()) return options.sortedBy { it.selected }.take(limit)
        return options.mapNotNull { o ->
            SearchMatch.score(listOf(o.label, o.id), query)?.let { o to it }
        }
            .sortedWith(compareBy({ it.second }, { !it.first.selected }))
            .take(limit)
            .map { it.first }
    }
}
