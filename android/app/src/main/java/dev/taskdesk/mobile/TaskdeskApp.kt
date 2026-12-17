package dev.taskdesk.mobile

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import com.google.firebase.FirebaseApp
import dev.taskdesk.mobile.push.NeedsYouSound
import com.google.firebase.FirebaseOptions

class TaskdeskApp : Application() {
    override fun onCreate() {
        super.onCreate()
        // Track previews from the first app start, even before anyone opens a chat.
        PreviewSeen.initialize(this)
        // The app's language also for what runs without a screen (a push, its actions): notification texts, channels.
        I18n.init(this)
        // The demo's sample tasks, shared by every app (web/demo.json, copied into the assets by the build).
        Demo.init(this)
        // Push only in a build with the Firebase values of a project (gradle.properties, taskdesk.fcm.*); without them
        // the app runs without push, like an iPhone build without the push entitlement.
        if (BuildConfig.FCM_APP_ID.isNotEmpty() && FirebaseApp.getApps(this).isEmpty()) {
            FirebaseApp.initializeApp(
                this,
                FirebaseOptions.Builder()
                    .setApplicationId(BuildConfig.FCM_APP_ID)
                    .setApiKey(BuildConfig.FCM_API_KEY)
                    .setProjectId(BuildConfig.FCM_PROJECT_ID)
                    .setGcmSenderId(BuildConfig.FCM_SENDER_ID)
                    .build(),
            )
        }
        // The Taskdesk network's node (MeshNode) runs while the app is in front: it starts when the app comes to the
        // front and stops when it goes to the background.
        MeshNode.init(this)
        // A server setup the phone started (Create my server) goes on: its watch runs again (docs/phone-setup.md).
        dev.taskdesk.mobile.setup.PhoneSetup.init(this)
        // This phone's own settings: notifications, links, Live text.
        dev.taskdesk.mobile.push.Push.load(this)
        LinkOpening.load(this)
        LiveText.load(this)
        Haptics.load(this)
        AppTheme.load(this)
        SideHide.load(this)
        androidx.lifecycle.ProcessLifecycleOwner.get().lifecycle.addObserver(object : androidx.lifecycle.DefaultLifecycleObserver {
            override fun onStart(owner: androidx.lifecycle.LifecycleOwner) {
                MeshNode.setForeground(true, Pairing.load(this@TaskdeskApp)?.mesh)
            }
            override fun onStop(owner: androidx.lifecycle.LifecycleOwner) = MeshNode.setForeground(false, null)
        })
        createChannels(this)
    }

    companion object {
        /** The bases of a task's channels; the id posted to adds the sound (NeedsYouSound.channel). */
        const val CHANNEL_TASKS = "tasks"
        const val CHANNEL_OTHER = "other"
        const val CHANNEL_PRIORITY = "priority"
        val pushBuilt: Boolean get() = BuildConfig.FCM_APP_ID.isNotEmpty()

        /** The notification channels, named in the app's language; again after a language change renames them (same ids)
         *  and after a change of the Needs you sound (a task's channel id names its sound, NeedsYouSoundRules). */
        fun createChannels(ctx: Context) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            // A task's channels carry this phone's "Sound when a chat needs you" (NeedsYouSound): one id per sound.
            NeedsYouSound.makeChannel(ctx, nm, CHANNEL_TASKS) { NotificationChannel(it, tr("Chats that need you"), NotificationManager.IMPORTANCE_HIGH) }
            nm.createNotificationChannel(NotificationChannel(CHANNEL_OTHER, tr("Reminders and sign-ins"), NotificationManager.IMPORTANCE_DEFAULT))
            // Priority tasks (Priority.kt): their cards show as heads-up, so they get through while the phone is in use.
            NeedsYouSound.makeChannel(ctx, nm, CHANNEL_PRIORITY) {
                NotificationChannel(it, tr("Priority chats"), NotificationManager.IMPORTANCE_HIGH).apply {
                    description = tr("Cards of the chats you marked as priority")
                    enableVibration(true)
                }
            }
        }
    }
}
