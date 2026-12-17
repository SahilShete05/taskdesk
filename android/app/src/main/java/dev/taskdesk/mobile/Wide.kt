package dev.taskdesk.mobile

import android.content.Context
import android.view.KeyEvent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * A wide screen (a tablet, an opened foldable, a phone turned sideways): the iPhone's split view
 * (ios/Taskdesk/TaskListView.swift `tasksPage`) as a list–detail layout. Pure rules, tested in WideTest.
 */
object Wide {
    /** From this window width (dp) on: the navigation rail, and the list beside the chat. Material's "medium" width class. */
    const val MIN_WIDTH = 600
    /** The chat and single pages keep a readable line length in the middle of a very wide window (iOS `Readable.width`). */
    const val READABLE = 820
    /** Single pages (Settings, To-dos) on a wide window. */
    const val PAGE = 720

    fun isWide(widthDp: Int) = widthDp >= MIN_WIDTH

    /** The list column: 320 to 400 dp, as on the iPhone (`navigationSplitViewColumnWidth(min: 320, ideal: 400)`). */
    fun listWidth(widthDp: Int): Int = (widthDp * 0.36f).toInt().coerceIn(320, 400)

    /**
     * Whether the list is hidden (the chat full width) after the open task changed, as on the iPhone: no open task
     * shows the list again; a task opened while none was open goes full width when that is the default; switching
     * from one task to another keeps the choice.
     */
    fun listHidden(hidden: Boolean, before: String?, now: String?, fullWidthDefault: Boolean): Boolean = when {
        now == null -> false
        before == null -> fullWidthDefault
        else -> hidden
    }

    /** "Chat full width by default" (Settings › App › This device): this device only, like the iPhone's `Store.chatFullscreenKey`. */
    private const val KEY = "chatFullscreen"
    private var flow: MutableStateFlow<Boolean>? = null

    fun fullWidth(context: Context): StateFlow<Boolean> =
        flow ?: MutableStateFlow(prefs(context).getBoolean(KEY, false)).also { flow = it }

    fun setFullWidth(context: Context, on: Boolean) {
        (fullWidth(context) as MutableStateFlow).value = on
        prefs(context).edit().putBoolean(KEY, on).apply()
    }

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences("behavior", 0)
}

/**
 * A hardware keyboard (a tablet's, a phone's over Bluetooth): the iPad's shortcuts with Ctrl for ⌘
 * (TaskListView.swift `keyboardShortcuts`, TaskDetailView.swift). ⌃⌘ becomes Ctrl+Shift. Send (Ctrl+Enter) is the reply
 * box's own (Composer.kt). Android lists them in its keyboard shortcuts helper (Meta+/), `MainActivity.onProvideKeyboardShortcuts`.
 */
object Shortcuts {
    sealed class Key {
        /** Ctrl+1…4: the tabs in their order (Tasks, To-dos, Browser when there, Settings). */
        data class Tab(val index: Int) : Key()
        data object NewTask : Key()
        /** Ctrl+R: refresh; in an open chat it also puts the cursor into the reply box. */
        data object Refresh : Key()
        /** Ctrl+[: back (the chat to the list, a page to the one before). */
        data object Back : Key()
        /** Ctrl+Shift+S: "Chat full width" / "Show the list" on a wide screen. */
        data object ToggleList : Key()
        /** Ctrl+Shift+A: archive the open task (unarchive an archived one), as Archive in Mail. */
        data object Archive : Key()
    }

    /** The shortcut of a key press (`ACTION_DOWN`), or null. Alt or Meta held: never ours. */
    fun of(keyCode: Int, ctrl: Boolean, shift: Boolean, alt: Boolean = false, meta: Boolean = false): Key? {
        if (!ctrl || alt || meta) return null
        return if (shift) when (keyCode) {
            KeyEvent.KEYCODE_S -> Key.ToggleList
            KeyEvent.KEYCODE_A -> Key.Archive
            else -> null
        } else when (keyCode) {
            in KeyEvent.KEYCODE_1..KeyEvent.KEYCODE_5 -> Key.Tab(keyCode - KeyEvent.KEYCODE_1)
            KeyEvent.KEYCODE_N -> Key.NewTask
            KeyEvent.KEYCODE_R -> Key.Refresh
            KeyEvent.KEYCODE_LEFT_BRACKET -> Key.Back
            else -> null
        }
    }

    /** Ctrl+Enter in the reply box sends (Enter alone adds a line), like ⌘↩ on the iPad. */
    fun sends(keyCode: Int, ctrl: Boolean) = ctrl && (keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER)

    /** The helper's list (label in the app's language, key code, Ctrl/Shift as `KeyEvent` meta flags). */
    val listed: List<Triple<String, Int, Int>> get() = listOf(
        Triple(tr("New chat"), KeyEvent.KEYCODE_N, KeyEvent.META_CTRL_ON),
        Triple(tr("Refresh / reply"), KeyEvent.KEYCODE_R, KeyEvent.META_CTRL_ON),
        Triple(tr("Send"), KeyEvent.KEYCODE_ENTER, KeyEvent.META_CTRL_ON),
        Triple(tr("Back"), KeyEvent.KEYCODE_LEFT_BRACKET, KeyEvent.META_CTRL_ON),
        Triple(tr("Archive##verb"), KeyEvent.KEYCODE_A, KeyEvent.META_CTRL_ON or KeyEvent.META_SHIFT_ON),
        Triple(tr("Chat full width / Show the list"), KeyEvent.KEYCODE_S, KeyEvent.META_CTRL_ON or KeyEvent.META_SHIFT_ON),
        Triple(tr("Chats"), KeyEvent.KEYCODE_1, KeyEvent.META_CTRL_ON),
        Triple(tr("To-dos"), KeyEvent.KEYCODE_2, KeyEvent.META_CTRL_ON),
        Triple(tr("Browser or Settings"), KeyEvent.KEYCODE_3, KeyEvent.META_CTRL_ON),
        Triple(tr("Settings"), KeyEvent.KEYCODE_4, KeyEvent.META_CTRL_ON),
    )
}
