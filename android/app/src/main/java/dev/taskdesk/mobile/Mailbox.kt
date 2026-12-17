package dev.taskdesk.mobile

import kotlinx.serialization.Serializable

/** Only the wire fields the native Inbox reads. No HTML rendering or loading remote resources. */
object Mailbox {
    @Serializable data class InboxData(
        val threads: List<Thread>,
        val sources: List<Source>,
        val auto: Automation,
        val rules: String,
    )
    @Serializable data class Automation(
        val on: Boolean,
        val provider: String? = null,
        val model: String? = null,
    )
    @Serializable data class Source(
        val id: String,
        val account: String,
        val channel: String,
        val label: String? = null,
        val level: Int,
        val connector: String? = null,
        val style: Style? = null,
        val sync: Sync? = null,
        val styleState: String? = null,
        val styleError: String? = null,
    )
    @Serializable data class Style(
        val text: String,
    )
    @Serializable data class Sync(
        val error: String? = null,
        val at: Long? = null,
    )
    @Serializable data class Thread(
        val id: String,
        val source: String,
        val subject: String? = null,
        val summary: String? = null,
        val people: List<String>,
        val messages: List<Message>,
        val state: String,
        val unread: Boolean? = null,
        val snoozeUntil: Long? = null,
        val draft: Draft? = null,
        val lastAt: Long? = null,
        val task: String? = null,
        val waits: String? = null,
        val researching: Long? = null,
        val url: String? = null,
    )
    @Serializable data class Message(
        val id: String,
        val from: String,
        val at: Long,
        val text: String,
        val fromMe: Boolean? = null,
    )
    @Serializable data class Draft(
        val text: String,
        val state: String,
        val error: String? = null,
    )
    @Serializable data class Search(
        val local: List<String>,
        val remote: List<Hit>,
        val errors: List<Problem>,
    )
    @Serializable data class Problem(
        val error: String,
    )
    @Serializable data class Hit(
        val source: String,
        val ext: String,
        val from: String,
        val subject: String,
        val snippet: String,
        val url: String? = null,
        val known: String? = null,
    )
    @Serializable data class Agenda(
        val accounts: List<CalendarAccount>,
        val events: List<Meeting>,
    )
    @Serializable data class CalendarAccount(
        val account: String,
        val error: String? = null,
    )
    @Serializable data class Meeting(
        val id: String,
        val account: String,
        val title: String,
        val start: Long,
        val end: Long,
        val allDay: Boolean,
        val location: String? = null,
        val url: String? = null,
        val join: Join? = null,
    )
    @Serializable data class Join(
        val url: String,
    )
    @Serializable data class Connectors(
        val connectors: List<Connector>,
    )
    @Serializable data class Connector(
        val connector: String,
        val channel: String,
        val account: String,
        val label: String,
    )
    @Serializable data class Outbox(
        val undoSeconds: Int,
        val items: List<OutItem>,
    )
    @Serializable data class Sent(val item: OutItem)
    @Serializable data class OutItem(
        val id: String,
        val kind: String,
        val thread: String? = null,
        val source: String,
        val body: MailBody,
        val sendAt: Long,
        val state: String,
        val error: String? = null,
    )
    @Serializable data class MailBody(
        val text: String? = null,
        val mode: String? = null,
        val msg: String? = null,
        val to: String? = null,
        val cc: String? = null,
        val bcc: String? = null,
        val subject: String? = null,
    )
    @Serializable data class Session(
        val task: String,
    )
    @Serializable data class Mail(
        val labels: List<String>? = null,
        val error: String? = null,
    )
    @Serializable data class Labels(
        val labels: List<Label>? = null,
        val error: String? = null,
    )
    @Serializable data class Label(
        val id: String,
        val name: String,
    )
    @Serializable data class Slack(
        val messages: List<SlackMessage>? = null,
        val error: String? = null,
    )
    @Serializable data class SlackMessage(
        val id: String,
        val reactions: List<Reaction>,
    )
    @Serializable data class Reaction(
        val name: String,
        val mine: Boolean,
        val count: Int,
    )
}

internal val Mailbox.Source.title get() = label?.takeIf { it.isNotBlank() } ?: account
internal val Mailbox.Thread.title get() = subject?.takeIf { it.isNotBlank() } ?: people.joinToString().ifBlank { messages.lastOrNull()?.from.orEmpty() }
internal val Mailbox.Thread.last get() = lastAt ?: messages.lastOrNull()?.at ?: 0L
internal val inboxGroups = linkedMapOf("needs" to "Needs you", "draft" to "Drafts ready", "handled" to "Handled by the agent", "fyi" to "FYI")
internal fun Mailbox.Thread.group(now: Long) = if ((snoozeUntil ?: 0) > now) "later" else state

/** Per attempt, not per network request. Retrying an unchanged send after a lost response reuses its key. */
internal class InboxSend {
    private var last: Map<String, Any?>? = null
    private var key = ""
    fun request(source: String, thread: String?, body: Map<String, String>, whenMs: Long?, zone: String): Map<String, Any?> {
        val fields = mutableMapOf<String, Any?>("body" to body, "tz" to zone)
        if (thread == null) fields.putAll(mapOf("kind" to "compose", "source" to source))
        else fields.putAll(mapOf("kind" to "reply", "thread" to thread))
        if (whenMs != null) fields["sendAt"] = whenMs
        if (fields != last) {
            key = java.util.UUID.randomUUID().toString()
            last = fields
        }
        return fields + ("key" to key)
    }
}
