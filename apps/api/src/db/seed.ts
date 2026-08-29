import { eq } from "drizzle-orm";
import { loadConfig } from "../config.js";
import { closeDb, getDb } from "./client.js";
import { hashPassword } from "../lib/crypto.js";
import {
  aiSettings,
  barberHours,
  barberServices,
  barbers,
  businessHours,
  businessSettings,
  knowledgeEntries,
  notificationTemplates,
  services,
  users,
  whatsappInstances,
} from "./schema.js";

const MAPS =
  "https://www.google.com/maps/place/Brazuca's+Barber+Shop/@33.9958023,-118.4483911,17z/data=!4m6!3m5!1s0x80c2bbf7e261f1a1:0x11f65118c226f069!8m2!3d33.9958023!4d-118.4483911";

export async function seedProductionBaseline() {
  const cfg = loadConfig();
  const db = getDb();

  const existingAdmin = await db.select().from(users).where(eq(users.email, cfg.SEED_ADMIN_EMAIL)).limit(1);
  if (!existingAdmin[0]) {
    await db.insert(users).values({
      email: cfg.SEED_ADMIN_EMAIL,
      name: "Brazuca's Admin",
      role: "ADMIN",
      passwordHash: await hashPassword(cfg.SEED_ADMIN_PASSWORD),
    });
  }

  const existingBiz = await db.select().from(businessSettings).limit(1);
  if (!existingBiz[0]) {
    await db.insert(businessSettings).values({
      id: "default",
      legalName: "Brazuca's Barber Shop",
      shortName: "Brazuca's",
      timezone: "America/Los_Angeles",
      addressStreet: "1418 Venice Blvd.",
      addressCity: "Venice",
      addressRegion: "CA",
      addressPostal: "90291",
      addressCountry: "US",
      phoneE164: "+16577893979",
      phoneDisplay: "(657) 789-3979",
      whatsappE164: null,
      website: null,
      instagram: "https://www.instagram.com/brazucasbarber/",
      facebook: "https://www.facebook.com/brazucasbarber/",
      googleMapsUrl: MAPS,
      latitude: 33.9958023,
      longitude: -118.4483911,
      slotIntervalMinutes: 30,
      minNoticeMinutes: 60,
      maxAdvanceDays: 45,
      autoBookingEnabled: false,
      followupEnabled: false,
      reminder24hEnabled: true,
      reminder2hEnabled: false,
      googleReviewUrl: MAPS,
      hoursConfirmation: "VERIFIED",
      branding: {
        ink: "#070707",
        gold: "#c6a04a",
        cream: "#f3eee4",
      },
    });
  }

  const existingAi = await db.select().from(aiSettings).limit(1);
  if (!existingAi[0]) {
    await db.insert(aiSettings).values({
      id: "default",
      enabled: true,
      repliesEnabled: true,
      model: cfg.AI_MODEL,
      defaultLanguage: "en",
    });
  }

  const hourRows = [
    { weekday: 1, closed: false, opensAt: "10:00:00", closesAt: "19:00:00" },
    { weekday: 2, closed: false, opensAt: "10:00:00", closesAt: "19:00:00" },
    { weekday: 3, closed: false, opensAt: "10:00:00", closesAt: "19:00:00" },
    { weekday: 4, closed: false, opensAt: "10:00:00", closesAt: "19:00:00" },
    { weekday: 5, closed: false, opensAt: "10:00:00", closesAt: "19:00:00" },
    { weekday: 6, closed: false, opensAt: "10:00:00", closesAt: "19:00:00" },
    { weekday: 7, closed: true, opensAt: null, closesAt: null },
  ];
  const existingHours = await db.select().from(businessHours);
  if (existingHours.length === 0) {
    await db.insert(businessHours).values(hourRows);
  }

  let [fabio] = await db.select().from(barbers).limit(1);
  if (!fabio) {
    const inserted = await db
      .insert(barbers)
      .values({
        name: "Fábio",
        displayName: "Fábio",
        active: true,
        bookable: true,
        notes:
          "Named as barber-owner in public Google reviews (Lucas Fedosi, observed 2026-08-28). Full legal name is not confirmed.",
      })
      .returning();
    fabio = inserted[0];
    await db.insert(barberHours).values(hourRows.map((h) => ({ ...h, barberId: fabio.id })));
  }

  const serviceDefs = [
    {
      slug: "haircut",
      nameEn: "Haircut",
      namePt: "Corte",
      descriptionEn: "Precision cuts tailored to your style.",
      descriptionPt: "Corte preciso, no seu estilo.",
      sortOrder: 1,
    },
    {
      slug: "beard",
      nameEn: "Beard",
      namePt: "Barba",
      descriptionEn: "Expert beard shaping and detailing.",
      descriptionPt: "Desenho e detalhe de barba com mão de barbeiro.",
      sortOrder: 2,
    },
    {
      slug: "eyebrows",
      nameEn: "Eyebrows",
      namePt: "Sobrancelha",
      descriptionEn: "Clean, sharp, and natural eyebrow grooming.",
      descriptionPt: "Acabamento limpo, marcado e natural.",
      sortOrder: 3,
    },
    {
      slug: "hair-system",
      nameEn: "Hair system",
      namePt: "Prótese capilar",
      descriptionEn: "High-quality hair systems for a natural look.",
      descriptionPt: "Sistema capilar com visual natural.",
      sortOrder: 4,
    },
    {
      slug: "hair-reconstruction",
      nameEn: "Hair reconstruction",
      namePt: "Reconstrução capilar",
      descriptionEn: "Restore density and finish with reconstruction work.",
      descriptionPt: "Reconstrução para recuperar fios e o acabamento.",
      sortOrder: 5,
    },
  ];

  for (const s of serviceDefs) {
    const [found] = await db.select().from(services).where(eq(services.slug, s.slug)).limit(1);
    let id = found?.id;
    if (!found) {
      const [row] = await db
        .insert(services)
        .values({
          ...s,
          durationMinutes: null,
          priceCents: null,
          enabled: true,
          bookable: false,
          durationStatus: "UNCONFIRMED",
          priceStatus: "UNCONFIRMED",
        })
        .returning();
      id = row.id;
    }
    if (id) {
      await db
        .insert(barberServices)
        .values({ barberId: fabio.id, serviceId: id })
        .onConflictDoNothing();
    }
  }

  const knowledge = [
    {
      category: "LOCATION",
      titleEn: "Where are you located?",
      titlePt: "Onde vocês ficam?",
      bodyEn:
        "Brazuca's Barber Shop is at 1418 Venice Blvd., Venice, CA 90291, in Los Angeles. This is Venice Boulevard, not the boardwalk. Google Maps: " +
        MAPS,
      bodyPt:
        "A Brazuca's Barber Shop fica no 1418 Venice Blvd., Venice, CA 90291, em Los Angeles. É a Venice Boulevard, não o calçadão da praia.",
      confirmation: "VERIFIED",
      sortOrder: 1,
    },
    {
      category: "HOURS",
      titleEn: "Opening hours",
      titlePt: "Horário de funcionamento",
      bodyEn:
        "Monday through Saturday, 10:00 AM–7:00 PM. Closed Sunday. Source: Google Maps, observed 2026-08-28 (owner-updated about 4 weeks prior). MapQuest publishes different hours; if a customer mentions a conflict, do not invent — say these are the hours on Google Maps and offer to confirm with the shop.",
      bodyPt:
        "Segunda a sábado, das 10h às 19h. Domingo fechado. Fonte: Google Maps, observado em 28/08/2026. O MapQuest mostra outro horário; se o cliente discordar, não invente — diga que este é o horário do Google Maps e ofereça confirmar com a casa.",
      confirmation: "VERIFIED",
      sortOrder: 2,
    },
    {
      category: "BOOKING",
      titleEn: "How to book",
      titlePt: "Como agendar",
      bodyEn:
        "The public shop number is (657) 789-3979. There is no Booksy, StyleSeat, or Fresha page for this Venice shop. Appointments are handled by message or phone. Automated WhatsApp booking is only allowed after the owner confirms service durations.",
      bodyPt:
        "O telefone público é (657) 789-3979. Não há página Booksy, StyleSeat ou Fresha confirmada para esta unidade em Venice. Horários são por mensagem ou telefone. Agendamento automático no WhatsApp só depois que o dono confirmar a duração dos serviços.",
      confirmation: "VERIFIED",
      sortOrder: 3,
    },
    {
      category: "GENERAL",
      titleEn: "Services offered",
      titlePt: "Serviços",
      bodyEn:
        "A public shop flyer lists: Haircut, Beard, Eyebrows, Hair system (wigs), and Hair reconstruction. There is no official public price list. Customer reviews mention $40–60 ranges; those are not shop menu prices and must not be quoted as official.",
      bodyPt:
        "O material público da casa lista: corte, barba, sobrancelha, prótese capilar e reconstrução. Não há tabela oficial de preços. Reviews de clientes citam faixas de US$ 40–60; isso não é cardápio e não deve ser falado como preço oficial.",
      confirmation: "VERIFIED",
      sortOrder: 4,
    },
    {
      category: "GENERAL",
      titleEn: "The barber",
      titlePt: "O barbeiro",
      bodyEn:
        "Public Google reviews name Fábio (also spelled Fabio) as the barber, and one review calls him the barber-owner. Do not invent last names, years of experience as an official figure, or additional staff.",
      bodyPt:
        "Nas avaliações públicas do Google o barbeiro é o Fábio (também escrito Fabio). Uma avaliação chama ele de barbeiro e dono. Não invente sobrenome, anos de experiência oficiais, nem outros funcionários.",
      confirmation: "VERIFIED",
      sortOrder: 5,
    },
    {
      category: "PAYMENT",
      titleEn: "Payment methods",
      titlePt: "Formas de pagamento",
      bodyEn:
        "Payment methods are not confirmed. Do not say the shop accepts cash, cards, Apple Pay, Venmo, Zelle, or any other method unless the owner adds it here. If asked, say it is not confirmed and offer to check with Fábio.",
      bodyPt:
        "Formas de pagamento não estão confirmadas. Não diga que aceita dinheiro, cartão, Apple Pay, Venmo, Zelle ou qualquer outro método até o dono cadastrar. Se perguntarem, diga que não está confirmado e se ofereça para checar com o Fábio.",
      confirmation: "UNCONFIRMED",
      sortOrder: 6,
    },
    {
      category: "PARKING",
      titleEn: "Parking",
      titlePt: "Estacionamento",
      bodyEn:
        "Parking instructions are not confirmed. Do not invent street-parking rules or a lot. Offer the address and Google Maps directions.",
      bodyPt:
        "Instruções de estacionamento não estão confirmadas. Não invente regra de rua ou estacionamento. Passe o endereço e o Google Maps.",
      confirmation: "UNCONFIRMED",
      sortOrder: 7,
    },
    {
      category: "POLICY",
      titleEn: "Cancellation and late arrival",
      titlePt: "Cancelamento e atraso",
      bodyEn:
        "Cancellation, no-show, and late-arrival policies are not published. Do not invent fees. If a customer needs to change a time, take the request and confirm with the shop if automated booking is disabled.",
      bodyPt:
        "Política de cancelamento, falta e atraso não está publicada. Não invente taxa. Se o cliente precisar mudar o horário, registre o pedido e confirme com a casa se o agendamento automático estiver desligado.",
      confirmation: "UNCONFIRMED",
      sortOrder: 8,
    },
    {
      category: "GENERAL",
      titleEn: "WhatsApp number status",
      titlePt: "Status do WhatsApp",
      bodyEn:
        "A public WhatsApp Business listing was not found during research on 2026-08-28. The phone (657) 789-3979 is confirmed on Google, Facebook, and MapQuest. Whether that line is on WhatsApp must be confirmed by the owner.",
      bodyPt:
        "Não foi encontrada listagem pública de WhatsApp Business na pesquisa de 28/08/2026. O telefone (657) 789-3979 está confirmado no Google, Facebook e MapQuest. Se essa linha tem WhatsApp, o dono precisa confirmar.",
      confirmation: "NEEDS_CONFIRMATION",
      sortOrder: 9,
    },
    {
      category: "INTERNAL",
      titleEn: "Owner notes — do not tell customers",
      titlePt: "Notas internas — não contar para clientes",
      bodyEn:
        "INTERNAL ONLY. Address is mixed-use (apartments at the same street address). Do not discuss other tenants, legal ownership documents, or unverified surnames with customers.",
      bodyPt:
        "SOMENTE INTERNO. O endereço é misto (apartamentos no mesmo número). Não comente outros inquilinos, documentos de dono, ou sobrenomes não confirmados com clientes.",
      confirmation: "VERIFIED",
      internal: true,
      sortOrder: 99,
    },
  ];

  const existingKnowledge = await db.select().from(knowledgeEntries);
  if (existingKnowledge.length === 0) {
    await db.insert(knowledgeEntries).values(knowledge);
  }

  const templates = [
    {
      slug: "reminder-24h",
      name: "24-hour reminder",
      bodyEn:
        "Hi {name}! Just a reminder that your appointment at Brazuca's is tomorrow at {time}. See you then!",
      bodyPt: "Olá, {name}! Passando para lembrar que seu horário na Brazuca's é amanhã às {time}. Até lá!",
    },
    {
      slug: "reminder-2h",
      name: "2-hour reminder",
      bodyEn: "Hi {name}! Your Brazuca's appointment is at {time} today. See you soon.",
      bodyPt: "Olá, {name}! Seu horário na Brazuca's é hoje às {time}. Te esperamos.",
    },
    {
      slug: "followup-thanks",
      name: "Post-visit thanks",
      enabled: false,
      bodyEn: "Thanks for coming in, {name}! Great to see you at Brazuca's.",
      bodyPt: "Valeu por vir, {name}! Foi um prazer te atender na Brazuca's.",
    },
    {
      slug: "followup-review",
      name: "Google review ask",
      enabled: false,
      bodyEn:
        "If you have a second, a Google review helps the shop a lot: {reviewUrl}",
      bodyPt: "Se tiver um minutinho, uma avaliação no Google ajuda demais a casa: {reviewUrl}",
    },
  ];
  for (const t of templates) {
    await db.insert(notificationTemplates).values({ enabled: t.enabled ?? true, ...t }).onConflictDoNothing();
  }

  const existingWa = await db.select().from(whatsappInstances).limit(1);
  if (!existingWa[0]) {
    await db.insert(whatsappInstances).values({
      provider: cfg.WHATSAPP_PROVIDER,
      instanceName: cfg.EVOLUTION_INSTANCE,
      status: "DISCONNECTED",
    });
  }
}

const isMain = process.argv[1]?.includes("seed.ts");
if (isMain) {
  seedProductionBaseline()
    .then(async () => {
      await closeDb();
      console.log("seed complete");
    })
    .catch(async (err) => {
      console.error(err);
      await closeDb();
      process.exit(1);
    });
}
