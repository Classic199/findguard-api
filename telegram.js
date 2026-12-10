const https = require("https");

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const ADMIN_CHAT_ID = String(process.env.TELEGRAM_ADMIN_CHAT_ID || "5575670222");
const AUTO_REPLY = String(process.env.TELEGRAM_AUTO_REPLY || "true").toLowerCase() !== "false";

function sendTelegramMessage(chatId, text) {
  return new Promise((resolve) => {
    if (!BOT_TOKEN || !chatId || !text) return resolve(false);
    const payload = JSON.stringify({
      chat_id: String(chatId),
      text: String(text).slice(0, 4000)
    });

    const req = https.request(
      {
        hostname: "api.telegram.org",
        path: `/bot${BOT_TOKEN}/sendMessage`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload)
        }
      },
      (res) => {
        res.on("data", () => {});
        res.on("end", () => resolve(res.statusCode >= 200 && res.statusCode < 300));
      }
    );
    req.on("error", () => resolve(false));
    req.setTimeout(6000, () => {
      req.destroy();
      resolve(false);
    });
    req.write(payload);
    req.end();
  });
}

async function notifyAdmin(text) {
  if (!ADMIN_CHAT_ID) return false;
  return sendTelegramMessage(ADMIN_CHAT_ID, text);
}

function buildOfflineGuidance(rawText) {
  const q = String(rawText || "").toLowerCase();

  if (q.includes("ripoti") || q.includes("finding") || q.includes("report") || q.includes("tuma")) {
    return (
      "MWONGOZO WA RIPOTI (KHALIDSEC LAB)\n\n" +
      "Ili ripoti yako iwe na nguvu, hakikisha ina mambo manne mafupi:\n" +
      "1. Labu & Kiwango (mfano: LAB_1_CRITICAL / HIGH / MEDIUM)\n" +
      "2. Ulichofanya (amri au hatua ulizopitia)\n" +
      "3. Ulichobaini (tabia ya mfumo au udhaifu uliouona)\n" +
      "4. Pendekezo (hatua sahihi ya kudhibiti au kurekebisha)\n\n" +
      "Swali lako pia limehifadhiwa ili mwalimu akilipitia aweze kukupa mwongozo zaidi."
    );
  }

  if (q.includes("3/3") || q.includes("2/3") || q.includes("1/3") || q.includes("hatua") || q.includes("step") || q.includes("kwama") || q.includes("stuck")) {
    return (
      "MWONGOZO WA UCHUNGUZI (KHALIDSEC LAB)\n\n" +
      "Ukifika hatua fulani na kuona majibu yanajirudia:\n" +
      "- Soma kwa makini dalili au kidokezo cha uchunguzi kilichorudi kwenye terminal.\n" +
      "- Badilisha mwelekeo wa hoja kulingana na hali ya hatua husika badala ya kurudia hoja ile ile.\n" +
      "- Tumia amri ya 'hali' kujihakikishia hali ya session yako.\n\n" +
      "Ujumbe wako umewekwa kwenye foleni ya mwalimu kwa ufuatiliaji zaidi."
    );
  }

  if (q.includes("anza") || q.includes("start") || q.includes("msaada") || q.includes("chunguza") || q.includes("lab")) {
    return (
      "KARIBU KHALIDSEC LAB\n\n" +
      "Kwa kuanza vizuri:\n" +
      "- Tumia 'msaada' na 'hali' kwenye terminal kujua mwelekeo wa session yako.\n" +
      "- Anza na Labu 1, soma kila majibu ya 'chunguza', na songa hatua kwa hatua.\n" +
      "- Ukikwama, eleza ulipo (Labu gani na hatua gani) na ulichoona.\n\n" +
      "Ujumbe wako umerekodiwa kwa ajili ya mwalimu."
    );
  }

  return (
    "KHALIDSEC LAB — MWONGOZO WA AWALI\n\n" +
    "Asante kwa ujumbe wako. Wakati mwalimu akijiandaa kukujibu moja kwa moja:\n" +
    "- Hakikisha umesoma majibu ya mwisho kwenye terminal ('dalili' / 'kidokezoChaUchunguzi').\n" +
    "- Jaribu hatua moja kwa utulivu na andika 'hali' ukitaka kuhakiki hali yako.\n\n" +
    "Swali lako limefikishwa kwa mwalimu."
  );
}

function createTelegramRouter(ctx) {
  return async function handleTelegramWebhook(req, res) {
    try {
      const update = req.body || {};
      const msg = update.message || update.edited_message;
      if (!msg || !msg.text) {
        return res.status(200).json({ ok: true });
      }

      const chatId = String(msg.chat && msg.chat.id ? msg.chat.id : "");
      const text = String(msg.text).trim();
      const senderName =
        (msg.from && (msg.from.username ? `@${msg.from.username}` : msg.from.first_name)) ||
        chatId;

      const isAdmin = ADMIN_CHAT_ID && chatId === ADMIN_CHAT_ID;

      if (isAdmin && text.startsWith("/")) {
        const parts = text.split(/\s+/);
        const cmd = parts[0].toLowerCase().split("@")[0];

        if (cmd === "/status") {
          const usersCount = Array.isArray(ctx.users) ? ctx.users.length : 0;
          const findingsCount = Array.isArray(ctx.labFindings) ? ctx.labFindings.length : 0;
          const logsCount = Array.isArray(ctx.auditLogs) ? ctx.auditLogs.length : 0;
          await sendTelegramMessage(
            chatId,
            `HALI YA KHALIDSEC LAB\n\n- Wanafunzi waliosajiliwa: ${usersCount}\n- Ripoti (Findings): ${findingsCount}\n- Audit logs: ${logsCount}\n- Auto-reply (Offline): ${AUTO_REPLY ? "ON" : "OFF"}`
          );
          return res.status(200).json({ ok: true });
        }

        if (cmd === "/findings") {
          const list = Array.isArray(ctx.labFindings) ? ctx.labFindings.slice(-5).reverse() : [];
          if (!list.length) {
            await sendTelegramMessage(chatId, "Hakuna ripoti (findings) zilizorekodiwa bado.");
          } else {
            const lines = list.map(
              (f, i) =>
                `${i + 1}. [${f.severity || f.level || "LAB"}] ${f.labId || f.lab || "-"} | ${f.userEmail || f.email || f.userId || "-"}\n   ${String(f.summary || f.description || f.finding || "").slice(0, 140)}`
            );
            await sendTelegramMessage(chatId, `RIPOTI ZA HIVI KARIBUNI (${list.length}):\n\n` + lines.join("\n\n"));
          }
          return res.status(200).json({ ok: true });
        }

        if (cmd === "/student") {
          const target = (parts[1] || "").toLowerCase();
          const users = Array.isArray(ctx.users) ? ctx.users : [];
          const found = users.find(
            (u) => String(u.id) === target || String(u.email || "").toLowerCase() === target
          );
          if (!found) {
            await sendTelegramMessage(chatId, "Mwanafunzi hajapatikana. Tumia: /student email_au_id");
          } else {
            await sendTelegramMessage(
              chatId,
              `MWANAFUNZI\n- ID: ${found.id}\n- Email: ${found.email}\n- Hali: ${found.account_status || "ACTIVE"}`
            );
          }
          return res.status(200).json({ ok: true });
        }

        if (cmd === "/msg") {
          const target = (parts[1] || "").toLowerCase();
          const bodyText = parts.slice(2).join(" ").trim();
          const users = Array.isArray(ctx.users) ? ctx.users : [];
          const found = users.find(
            (u) => String(u.id) === target || String(u.email || "").toLowerCase() === target
          );
          if (!found || !bodyText) {
            await sendTelegramMessage(chatId, "Matumizi: /msg email_au_id ujumbe wako");
          } else if (typeof ctx.pushAdminMessage === "function") {
            ctx.pushAdminMessage(found, bodyText);
            await sendTelegramMessage(chatId, `Ujumbe umetumwa kwa ${found.email}.`);
          } else {
            await sendTelegramMessage(chatId, "Sehemu ya kutuma ujumbe kwenda kwa mwanafunzi haijaunganishwa bado.");
          }
          return res.status(200).json({ ok: true });
        }
      }

      if (!isAdmin) {
        await notifyAdmin(
          `UJUMBE MPYA KWENYE BOTI\nKutoka: ${senderName} (chat: ${chatId})\nUjumbe: ${text}`
        );
        if (AUTO_REPLY) {
          await sendTelegramMessage(chatId, buildOfflineGuidance(text));
        }
      }

      return res.status(200).json({ ok: true });
    } catch (err) {
      return res.status(200).json({ ok: true });
    }
  };
}

module.exports = {
  sendTelegramMessage,
  notifyAdmin,
  createTelegramRouter
};
