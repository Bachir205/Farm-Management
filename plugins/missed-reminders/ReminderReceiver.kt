package com.bachir205.farm

import android.content.Context
import android.content.Intent
import android.util.Log
import expo.modules.notifications.notifications.interfaces.INotificationContent
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationContent
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.triggers.DateTrigger
import expo.modules.notifications.service.NotificationsService

/**
 * Stands in the place of the receiver of expo-notifications, and does all that it does.
 *
 * A phone that is switched off forgets its alarms. When it is started again, or when the app
 * was updated, expo-notifications sets them anew and drops those whose moment has passed. Just
 * before that, the ones that are still worth something are shown.
 *
 * Until when that is, and what it says by then, was worked out when the reminder was planned:
 * `late` in its data (lateFrom in src/features/notifications/own-notifications.ts). One without
 * it is dropped as before.
 */
class ReminderReceiver : NotificationsService() {
  override fun onSetupScheduledNotifications(context: Context, intent: Intent) {
    val now = System.currentTimeMillis()
    for (planned in getSchedulingDelegate(context).getAllScheduledNotifications()) {
      try {
        val words = wordsOfMissed(planned, now) ?: continue
        val late = NotificationRequest(planned.identifier, saying(words, planned.content), planned.trigger)
        receive(context, Notification(late))
      } catch (error: Exception) {
        Log.w("ReminderReceiver", "A reminder that was missed could not be shown.", error)
      }
    }
    super.onSetupScheduledNotifications(context, intent)
  }

  /** What a reminder that was missed says now. Null for one that is still to come, and for one that is of no use any more. */
  private fun wordsOfMissed(planned: NotificationRequest, now: Long): String? {
    val trigger = planned.trigger as? DateTrigger ?: return null
    val stretches = planned.content.body?.optJSONArray("late") ?: return null
    if (trigger.timestamp > now) {
      return null
    }
    for (index in 0 until stretches.length()) {
      val stretch = stretches.getJSONObject(index)
      if (now >= stretch.getLong("from") && now < stretch.getLong("to")) {
        return stretch.getString("body")
      }
    }
    return null
  }

  /** The same notification with other words. How it rings is said by its channel. */
  private fun saying(words: String, content: INotificationContent): NotificationContent {
    val same = NotificationContent.Builder()
      .setTitle(content.title)
      .setText(words)
      .setBody(content.body)
      .setPriority(content.priority)
      .setAutoDismiss(content.isAutoDismiss)
    if (!content.shouldPlayDefaultSound) {
      same.setSound(null)
    }
    return same.build()
  }
}
