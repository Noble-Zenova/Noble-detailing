// Hourly Netlify scheduled function: appointment reminder emails, plus clean-up of unpaid holds and missed memberships.
import { dateNow } from "./lib/rules.mjs";
import {
    PHONE,
    appointmentStart,
    changeNote,
    dayIds,
    getRecord,
    saveRecord,
    sendMail,
    sweepHolds,
    sweepMemberships,
    tomorrow,
} from "./lib/core.mjs";

const HOUR = 3600000;
const torontoHour = (now) =>
    Number(
        new Intl.DateTimeFormat("en-CA", {
            timeZone: "America/Toronto",
            hour: "2-digit",
            hourCycle: "h23",
        }).format(new Date(now)),
    );
const prettyDate = (date) =>
    new Intl.DateTimeFormat("en-CA", {
        timeZone: "UTC",
        weekday: "long",
        month: "long",
        day: "numeric",
    }).format(new Date(date + "T12:00:00Z"));

// Which reminder is due for this booking right now, if any.
//  - "day": the day before, sent 24–27 hours ahead so the reschedule link still works.
//  - "morning": on the day, from 7 AM Toronto time, before arrival.
export function dueReminder(record, now) {
    if (record.kind !== "booking" || record.status !== "confirmed" || record.data.slot.custom)
        return null;
    const sent = record.reminders || {};
    const hours = (appointmentStart(record) - now) / HOUR;
    if (hours <= 0) return null;
    if (!sent.day && hours <= 27 && hours > 12) return "day";
    if (!sent.morning && record.data.date === dateNow() && torontoHour(now) >= 7)
        return "morning";
    return null;
}
function message(record, type, now) {
    const d = record.data;
    const when = `${type === "day" ? "tomorrow" : "today"}, ${prettyDate(d.date)} at ${d.slot.label}`;
    const where =
        d.location === "shop"
            ? `At our Kanata shop: ${d.address}`
            : `We're coming to you at: ${Object.values(d.address).filter(Boolean).join(", ")}\nPlease make space in the driveway and remove valuables.`;
    const cars = d.vehicles.length === 1 ? "1 vehicle" : `${d.vehicles.length} vehicles`;
    return {
        subject: `Reminder: your Noble detail ${type === "day" ? "tomorrow" : "today"} at ${d.slot.label} · ${record.reference}`,
        text: `Hello ${d.contact.fullName},\n\nThis is a reminder of your detailing appointment ${when} (${cars}).\n\n${where}\n\nReference: ${record.reference}\n\n${changeNote(record, now)}\n\nQuestions? Reply to this email or call ${PHONE}.\n\nNoble Detailing`,
    };
}
export async function runReminders(now = Date.now()) {
    await sweepHolds(now);
    await sweepMemberships();
    let sent = 0;
    for (const date of [dateNow(), tomorrow()]) {
        for (const id of await dayIds(date)) {
            try {
                const record = await getRecord(id);
                if (!record || record.data.date !== date) continue;
                const type = dueReminder(record, now);
                if (!type) continue;
                const { subject, text } = message(record, type, now);
                // Idempotency key per booking, reminder and date: a retry never sends twice.
                await sendMail(subject, text, `reminder-${type}-${id}-${date}`, record.data.contact.email);
                await saveRecord(id, (current) => ({
                    ...current,
                    reminders: { ...current.reminders, [type]: new Date(now).toISOString() },
                }));
                sent++;
            } catch (error) {
                console.error("Reminder failed:", error.name);
            }
        }
    }
    return sent;
}
export default async () => {
    const sent = await runReminders();
    console.log(`Reminders sent: ${sent}`);
};
export const config = { schedule: "@hourly" };
