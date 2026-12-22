import {
  ActionRowBuilder,
  Attachment,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChannelType,
  ChatInputCommandInteraction,
  Client,
  EmbedBuilder,
  FileUploadBuilder,
  Guild,
  Interaction,
  InteractionContextType,
  LabelBuilder,
  Locale,
  Message,
  MessageFlags,
  ModalBuilder,
  ModalSubmitInteraction,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextChannel,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { firstValueFrom } from 'rxjs';
import {
  closeSupportTicket,
  getBannedGuild,
  getSupportTicketBySupportChannel,
  listOpenSupportTickets,
  deleteSupportTicket,
  getOpenSupportTicketByRequester,
  getSupportConfig,
  getSupportTicket,
  insertSupportTicket,
  SupportTicketRow,
  updateSupportTicketChannels,
  upsertSupportConfig,
} from '../database/sql.js';

// ─────────────────────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────────────────────

const SUPPORT_GUILD_ID = process.env.SUPPORT_GUILD_ID ?? '';
const SUPPORT_CATEGORY_ID = process.env.SUPPORT_CATEGORY_ID ?? '';
const SUPPORT_ROLE_ID = process.env.SUPPORT_ROLE_ID ?? '';

/** Afficher le pseudo du membre du support dans les réponses envoyées au demandeur. */
const SHOW_STAFF_NAME = true;

/** Taille max d'une image relayée (limite d'upload par défaut de Discord : 10 Mo). */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const COLORS = {
  panel: 0x5865f2,
  open: 0x5865f2,
  reply: 0x57f287,
  closed: 0x99aab5,
} as const;

const ID = {
  command: 'support-initialise',
  openButton: 'support:open',
  newModal: 'support:new',
  subject: 'support:subject',
  description: 'support:description',
  img1: 'support:img1',
  img2: 'support:img2',
  replyButton: 'support:reply:', // + ticketId
  replyModal: 'support:replymodal:', // + ticketId
  replyText: 'support:replytext',
  closeButton: 'support:close:', // + ticketId
} as const;

// Textes FR — à brancher sur ton messages.types.ts pour les 5 langues
/*
const T = {
  ownerOnly: '❌ Seul le propriétaire du serveur peut initialiser le support.',
  missingPerms: (p: string[]) => `❌ Il me manque ces permissions : ${p.join(', ')}`,
  initDone: (ch: string) => `✅ Le support est initialisé dans ${ch}.`,
  panelTitle: '🎫 Support',
  panelText:
    "Besoin d'aide ? Clique sur le bouton ci-dessous pour ouvrir une demande.\n" +
    'Un salon privé sera créé pour suivre ta demande avec notre équipe.',
  panelButton: 'Nouvelle demande',
  modalTitle: 'Nouvelle demande de support',
  subjectLabel: 'Objet de la demande',
  subjectDesc: 'Un résumé en quelques mots',
  descriptionLabel: 'Description détaillée',
  descriptionDesc: 'Explique ton problème le plus précisément possible',
  img1Label: 'Image 1 (facultatif)',
  img2Label: 'Image 2 (facultatif)',
  imgDesc: "Capture d'écran ou image utile",
  notConfigured: "❌ Le support n'est pas configuré sur ce serveur.",
  supportUnavailable: '❌ Le service de support est momentanément indisponible.',
  alreadyOpen: (ch: string) => `ℹ️ Tu as déjà une demande en cours : ${ch}`,
  processing: '⏳ Ta demande est déjà en cours de création…',
  ticketCreated: (ch: string) => `✅ Ta demande a été créée : ${ch}`,
  ignoredFiles: (n: number) => `\n⚠️ ${n} fichier(s) ignoré(s) (images uniquement, 10 Mo max).`,
  genericError: '❌ Une erreur est survenue, réessaie plus tard.',
  staffOnly: '❌ Réservé à l’équipe support.',
  ticketNotFound: '❌ Ticket introuvable.',
  ticketClosed: 'ℹ️ Ce ticket est déjà clôturé.',
  replyModalTitle: (n: string) => `Répondre au ticket #${n}`,
  replyLabel: 'Réponse',
  replySent: '✅ Réponse envoyée au demandeur.',
  requesterChannelGone: '❌ Le salon du demandeur est introuvable (supprimé ?).',
  staffTeam: 'Équipe support',
  closedByStaff: (who: string) => `🔒 Ticket clôturé par ${who}.`,
  closedForUser: '🔒 Cette demande a été clôturée par l’équipe support. Merci !',
  statusOpen: '🟢 Ouvert',
  statusClosed: '🔒 Clôturé',
  closedDone: (n: string) => `✅ Ticket #${n} clôturé.`,
  ticketNotFoundOrClosed: '❌ Ticket introuvable ou déjà clôturé.',
  noOpenTickets: '✅ Aucun ticket ouvert.',
  openTicketsTitle: (n: number) => `🎫 Tickets ouverts (${n})`,
  prefixCloseUsage: 'Usage : `!support close <numéro>` (ou sans numéro, dans le salon du ticket).',
  prefixHelp:
    '**Commandes support**\n' +
    '`!support list` — tickets ouverts\n' +
    '`!support close [numéro]` — clôturer un ticket (sans numéro : celui du salon courant)\n' +
    '`!support help` — cette aide',
  bannedGuild: '❌ Ce serveur n’est pas autorisé à utiliser ce bot.',
} as const;
*/

const T = {
  ownerOnly: '❌ Only the server owner can set up support.',
  missingPerms: (p: string[]) => `❌ I'm missing these permissions: ${p.join(', ')}`,
  initDone: (ch: string) => `✅ Support has been set up in ${ch}.`,
  panelTitle: '🎫 Support',
  panelText:
    'Need help? Click the button below to open a request.\n' +
    'A private channel will be created so you can follow your request with our team.',
  panelButton: 'New request',
  modalTitle: 'New support request',
  subjectLabel: 'Subject',
  subjectDesc: 'A short summary of your request',
  descriptionLabel: 'Detailed description',
  descriptionDesc: 'Describe your issue as precisely as possible',
  img1Label: 'Image 1 (optional)',
  img2Label: 'Image 2 (optional)',
  imgDesc: 'A screenshot or any useful image',
  notConfigured: '❌ Support is not set up on this server.',
  supportUnavailable: '❌ The support service is temporarily unavailable.',
  alreadyOpen: (ch: string) => `ℹ️ You already have an open request: ${ch}`,
  processing: '⏳ Your request is already being created…',
  ticketCreated: (ch: string) => `✅ Your request has been created: ${ch}`,
  ignoredFiles: (n: number) => `\n⚠️ ${n} file(s) ignored (images only, 10 MB max).`,
  genericError: '❌ Something went wrong, please try again later.',
  staffOnly: '❌ Support team only.',
  ticketNotFound: '❌ Ticket not found.',
  ticketClosed: 'ℹ️ This ticket is already closed.',
  replyModalTitle: (n: string) => `Reply to ticket #${n}`,
  replyLabel: 'Reply',
  replySent: '✅ Reply sent to the requester.',
  requesterChannelGone: "❌ The requester's channel could not be found (deleted?).",
  staffTeam: 'Support team',
  replySentBy: (who: string) => `↪️ Reply sent by ${who}`,
  requesterFooter: 'Your request has been sent to the support team. You will receive the answer here.',
  closedByStaff: (who: string) => `🔒 Ticket closed by ${who}.`,
  closedForUser: '🔒 This request has been closed by the support team. Thank you!',
  fieldServer: 'Server',
  fieldRequester: 'Requester',
  fieldStatus: 'Status',
  statusOpen: '🟢 Open',
  statusClosed: '🔒 Closed',
  replyButton: 'Reply',
  closeButton: 'Close',
  closedDone: (n: string) => `✅ Ticket #${n} closed.`,
  ticketNotFoundOrClosed: '❌ Ticket not found or already closed.',
  noOpenTickets: '✅ No open tickets.',
  openTicketsTitle: (n: number) => `🎫 Open tickets (${n})`,
  prefixCloseUsage: 'Usage: `!support close <number>` (or without a number, inside the ticket channel).',
  prefixHelp:
    '**Support commands**\n' +
    '`!support list` — open tickets\n' +
    '`!support close [number]` — close a ticket (no number: the one in the current channel)\n' +
    '`!support category [id]` — show or set the category for new tickets\n' +
    '`!support help` — this help\n\n' +
    'In a ticket channel, everything you type is sent to the requester, except messages starting with `//` (internal notes).',
  categoryCurrent: (c: string) => `📁 Category for new tickets: ${c}\nTo change it: \`!support category <category id>\``,
  categoryNone: '⚠️ No category configured. Use `!support category <category id>`.',
  categoryNotFound: '❌ Category not found on this server. Provide the ID of a **category** (right-click → Copy ID).',
  categoryMissingPerms: (p: string[]) => `❌ In this category, I'm missing: ${p.join(', ')}`,
  categorySaved: (c: string) => `✅ New tickets will be created in ${c}.\nTickets that are already open stay where they are.`,
  categoryAdminOnly: '❌ You need the "Manage Channels" permission to change the category.',
  bannedGuild: '❌ This server is not allowed to use this bot.',
  requesterMessageAuthor: (who: string) => `💬 ${who}`,
  internalNoteHint: 'ℹ️ Messages starting with `//` stay internal and are not sent to the requester.',
  relayFailed: '⚠️ This message could not be forwarded. Please try again later.',
} as const;

// ─────────────────────────────────────────────────────────────
// Initialisation + commande
// ─────────────────────────────────────────────────────────────

/** À appeler au démarrage : vérifie la configuration. */
export function initSupport(): void {
  const missing = Object.entries({ SUPPORT_GUILD_ID, SUPPORT_CATEGORY_ID, SUPPORT_ROLE_ID })
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) {
    console.warn(`[support] Variables d'environnement manquantes : ${missing.join(', ')}`);
  }
}

export const supportCommand = new SlashCommandBuilder()
  .setName(ID.command)
  .setDescription('Set up the support system in a channel')
  .setDescriptionLocalizations({
    [Locale.French]: 'Initialiser le système de support dans un salon',
    [Locale.SpanishES]: 'Configurar el sistema de soporte en un canal',
    [Locale.German]: 'Das Support-System in einem Kanal einrichten',
    [Locale.Polish]: 'Skonfiguruj system wsparcia na kanale',
  })
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((o) =>
    o
      .setName('channel')
      .setDescription('Channel where the support request button will be posted')
      .setDescriptionLocalizations({
        [Locale.French]: 'Salon où publier le bouton de demande de support',
        [Locale.SpanishES]: 'Canal donde se publicará el botón de solicitud de soporte',
        [Locale.German]: 'Kanal, in dem der Support-Anfrage-Button veröffentlicht wird',
        [Locale.Polish]: 'Kanał, na którym zostanie opublikowany przycisk zgłoszenia',
      })
      .addChannelTypes(ChannelType.GuildText)
      .setRequired(true),
  );

// ─────────────────────────────────────────────────────────────
// Routeur — à appeler dans InteractionCreate
// Retourne true si l'interaction a été prise en charge.
// ─────────────────────────────────────────────────────────────

export async function handleSupportInteraction(i: Interaction): Promise<boolean> {
  try {
    if (i.isChatInputCommand() && i.commandName === ID.command) {
      await handleInit(i);
      return true;
    }
    if (i.isButton()) {
      if (i.customId === ID.openButton) return await done(handleOpenButton(i));
      if (i.customId.startsWith(ID.replyButton)) return await done(handleReplyButton(i));
      if (i.customId.startsWith(ID.closeButton)) return await done(handleCloseButton(i));
    }
    if (i.isModalSubmit()) {
      if (i.customId === ID.newModal) return await done(handleNewTicketSubmit(i));
      if (i.customId.startsWith(ID.replyModal)) return await done(handleReplySubmit(i));
    }
  } catch (err) {
    console.error('[support]', err);
    if (i.isRepliable()) {
      const payload = { content: T.genericError, flags: MessageFlags.Ephemeral } as const;
      if (i.deferred || i.replied) await i.followUp(payload).catch(() => null);
      else await i.reply(payload).catch(() => null);
    }
    return true;
  }
  return false;
}

async function done(p: Promise<unknown>): Promise<true> {
  await p;
  return true;
}

// ─────────────────────────────────────────────────────────────
// 1) /support-initialise
// ─────────────────────────────────────────────────────────────

const REQUIRED_PERMS: [bigint, string][] = [
  [PermissionFlagsBits.ViewChannel, 'View Channels'],
  [PermissionFlagsBits.SendMessages, 'Send Messages'],
  [PermissionFlagsBits.EmbedLinks, 'Embed Links'],
  [PermissionFlagsBits.AttachFiles, 'Attach Files'],
  [PermissionFlagsBits.ManageChannels, 'Manage Channels'],
  [PermissionFlagsBits.ManageRoles, 'Manage Permissions'],
];

async function handleInit(i: ChatInputCommandInteraction): Promise<void> {
  if (!i.inCachedGuild()) return;

  if (i.user.id !== i.guild.ownerId) {
    await i.reply({ content: T.ownerOnly, flags: MessageFlags.Ephemeral });
    return;
  }
  if (await firstValueFrom(getBannedGuild(i.guild.id))) {
    await i.reply({ content: T.bannedGuild, flags: MessageFlags.Ephemeral });
    return;
  }

  const channel = i.options.getChannel('channel', true, [ChannelType.GuildText]);
  const me = i.guild.members.me!;

  // Vérifie les permissions dans le salon et dans la catégorie où seront créés les tickets
  const panelPerms = channel.permissionsFor(me);
  const categoryPerms = channel.parent ? channel.parent.permissionsFor(me) : me.permissions;
  const missing = REQUIRED_PERMS.filter(
    ([flag]) => !panelPerms.has(flag) || !categoryPerms.has(flag),
  ).map(([, name]) => name);
  if (missing.length) {
    await i.reply({ content: T.missingPerms(missing), flags: MessageFlags.Ephemeral });
    return;
  }

  await i.deferReply({ flags: MessageFlags.Ephemeral });

  // Supprime l'ancien panneau s'il existe
  const old = await firstValueFrom(getSupportConfig(i.guild.id));
  if (old) {
    const oldChannel = i.guild.channels.cache.get(old.panel_channel_id);
    if (oldChannel?.isTextBased()) {
      await oldChannel.messages.delete(old.panel_message_id).catch(() => null);
    }
  }

  const panel = await channel.send({
    embeds: [
      new EmbedBuilder()
        .setColor(COLORS.panel)
        .setTitle(T.panelTitle)
        .setDescription(T.panelText),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(ID.openButton)
          .setLabel(T.panelButton)
          .setEmoji('🎫')
          .setStyle(ButtonStyle.Primary),
      ),
    ],
  });

  await firstValueFrom(upsertSupportConfig(i.guild.id, channel.id, panel.id, i.user.id));

  await i.editReply(T.initDone(channel.toString()));
}

// ─────────────────────────────────────────────────────────────
// 2) Bouton « Nouvelle demande » → modal
// ─────────────────────────────────────────────────────────────

async function handleOpenButton(i: ButtonInteraction): Promise<void> {
  if (!i.inCachedGuild()) return;

  if (await firstValueFrom(getBannedGuild(i.guild.id))) {
    await i.reply({ content: T.bannedGuild, flags: MessageFlags.Ephemeral });
    return;
  }

  // Un membre ne peut pas ouvrir 2 demandes en parallèle sur le même serveur
  const existing = await firstValueFrom(getOpenSupportTicketByRequester(i.guild.id, i.user.id));
  if (existing) {
    const ch = existing.requester_channel_id
      ? i.guild.channels.cache.get(existing.requester_channel_id)
      : undefined;
    if (ch) {
      await i.reply({ content: T.alreadyOpen(ch.toString()), flags: MessageFlags.Ephemeral });
      return;
    }
    // Salon supprimé à la main → on libère le ticket fantôme
    await firstValueFrom(closeSupportTicket(existing.id, 'system'));
    if (existing.requester_channel_id) openRequesterChannels.delete(existing.requester_channel_id);
    if (existing.support_channel_id) openSupportChannels.delete(existing.support_channel_id);
  }

  await i.showModal(
    new ModalBuilder()
      .setCustomId(ID.newModal)
      .setTitle(T.modalTitle)
      .addLabelComponents(
        new LabelBuilder()
          .setLabel(T.subjectLabel)
          .setDescription(T.subjectDesc)
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId(ID.subject)
              .setStyle(TextInputStyle.Short)
              .setMinLength(3)
              .setMaxLength(100)
              .setRequired(true),
          ),
        new LabelBuilder()
          .setLabel(T.descriptionLabel)
          .setDescription(T.descriptionDesc)
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId(ID.description)
              .setStyle(TextInputStyle.Paragraph)
              .setMinLength(10)
              .setMaxLength(4000)
              .setRequired(true),
          ),
        imageLabel(ID.img1, T.img1Label),
        imageLabel(ID.img2, T.img2Label),
      ),
  );
}

function imageLabel(customId: string, label: string): LabelBuilder {
  return new LabelBuilder()
    .setLabel(label)
    .setDescription(T.imgDesc)
    .setFileUploadComponent(
      new FileUploadBuilder().setCustomId(customId).setRequired(false).setMinValues(0).setMaxValues(1),
    );
}

// ─────────────────────────────────────────────────────────────
// 3) Soumission du modal → création des deux salons
// ─────────────────────────────────────────────────────────────

const pendingTickets = new Set<string>();

async function handleNewTicketSubmit(i: ModalSubmitInteraction): Promise<void> {
  if (!i.inCachedGuild()) return;

  const key = `${i.guild.id}:${i.user.id}`;
  if (pendingTickets.has(key)) {
    await i.reply({ content: T.processing, flags: MessageFlags.Ephemeral });
    return;
  }
  pendingTickets.add(key);

  // Ressources créées, pour pouvoir nettoyer en cas d'échec
  let ticketId: number | null = null;
  let requesterChannel: TextChannel | null = null;
  let supportChannel: TextChannel | null = null;

  try {
    await i.deferReply({ flags: MessageFlags.Ephemeral }); // avant tout await (évite 10062)

    const subject = i.fields.getTextInputValue(ID.subject).trim();
    const description = i.fields.getTextInputValue(ID.description).trim();
    const { images, ignored } = collectImages(i, [ID.img1, ID.img2]);

    const config = await firstValueFrom(getSupportConfig(i.guild.id));
    if (!config) {
      await i.editReply(T.notConfigured);
      return;
    }

    const supportGuild = i.client.guilds.cache.get(SUPPORT_GUILD_ID);
    if (!supportGuild) {
      await i.editReply(T.supportUnavailable);
      return;
    }

    // Re-vérification (le membre a pu rouvrir le modal dans un autre onglet)
    const existing = await firstValueFrom(getOpenSupportTicketByRequester(i.guild.id, i.user.id));
    if (existing?.requester_channel_id && i.guild.channels.cache.has(existing.requester_channel_id)) {
      await i.editReply(T.alreadyOpen(`<#${existing.requester_channel_id}>`));
      return;
    }

    // Insertion d'abord pour obtenir le numéro de ticket
    const ticket = await firstValueFrom(
      insertSupportTicket(i.guild.id, i.guild.name, i.user.id, i.user.username, subject, description),
    );
    ticketId = ticket.id;
    const num = ticketNumber(ticket.id);

    // Salon du demandeur, dans la même catégorie que le panneau
    const panelChannel = i.guild.channels.cache.get(config.panel_channel_id);
    requesterChannel = await i.guild.channels.create({
      name: `ticket-${num}-${slug(i.user.username)}`,
      type: ChannelType.GuildText,
      parent: panelChannel?.parentId ?? undefined,
      topic: `Ticket #${num} — ${subject}`,
      permissionOverwrites: [
        { id: i.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        {
          id: i.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
          ],
        },
        {
          id: i.client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.AddReactions,
          ],
        },
      ],
    });

    // Salon côté serveur de support, visible uniquement par @support
    supportChannel = await supportGuild.channels.create({
      name: `ticket-${num}-${slug(i.guild.name)}`,
      type: ChannelType.GuildText,
      parent: SUPPORT_CATEGORY_ID,
      topic: `Ticket #${num} — ${i.guild.name} (${i.guild.id}) — ${i.user.username}`,
      permissionOverwrites: [
        { id: supportGuild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        {
          id: SUPPORT_ROLE_ID,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
          ],
        },
        {
          id: i.client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.MentionEveryone, // pour pinger @support même s'il n'est pas mentionnable
          ],
        },
      ],
    });

    const files = toFiles(images);

    const supportMessage = await supportChannel.send({
      content: `<@&${SUPPORT_ROLE_ID}>\n${T.internalNoteHint}`,
      embeds: [buildStaffTicketEmbed(ticket, i.guild, i.user.displayAvatarURL())],
      components: [staffButtons(ticket.id)],
      files,
      allowedMentions: { roles: [SUPPORT_ROLE_ID] },
    });

    await requesterChannel.send({
      content: `<@${i.user.id}>`,
      embeds: [
        new EmbedBuilder()
          .setColor(COLORS.open)
          .setTitle(`🎫 Ticket #${num} — ${subject}`)
          .setDescription(description)
          .setFooter({ text: T.requesterFooter })
          .setTimestamp(),
      ],
      files,
      allowedMentions: { users: [i.user.id] },
    });

    await firstValueFrom(
      updateSupportTicketChannels(ticket.id, requesterChannel.id, supportChannel.id, supportMessage.id),
    );
    openRequesterChannels.set(requesterChannel.id, ticket.id);
    openSupportChannels.set(supportChannel.id, ticket.id);

    await i.editReply(
      T.ticketCreated(requesterChannel.toString()) + (ignored > 0 ? T.ignoredFiles(ignored) : ''),
    );
  } catch (err) {
    console.error('[support] Création du ticket échouée', err);
    // Nettoyage pour ne pas laisser de demi-ticket
    await requesterChannel?.delete().catch(() => null);
    await supportChannel?.delete().catch(() => null);
    if (ticketId !== null) {
      await firstValueFrom(deleteSupportTicket(ticketId)).catch(() => null);
    }
    await i.editReply(T.genericError).catch(() => null);
  } finally {
    pendingTickets.delete(key);
  }
}

function buildStaffTicketEmbed(ticket: SupportTicketRow, guild: Guild, avatarUrl: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.open)
    .setTitle(`🎫 Ticket #${ticketNumber(ticket.id)} — ${ticket.subject}`)
    .setDescription(ticket.description)
    .setThumbnail(guild.iconURL() ?? null)
    .setAuthor({ name: ticket.user_tag, iconURL: avatarUrl })
    .addFields(
      { name: T.fieldServer, value: `${guild.name}\n\`${guild.id}\``, inline: true },
      { name: T.fieldRequester, value: `${ticket.user_tag}\n\`${ticket.user_id}\``, inline: true },
      { name: T.fieldStatus, value: T.statusOpen, inline: true },
    )
    .setTimestamp(new Date(ticket.created_at));
}

function staffButtons(ticketId: number, disabled = false): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${ID.replyButton}${ticketId}`)
      .setLabel(T.replyButton)
      .setEmoji('✉️')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`${ID.closeButton}${ticketId}`)
      .setLabel(T.closeButton)
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
  );
}

// ─────────────────────────────────────────────────────────────
// 4) Côté support : « Répondre »
// ─────────────────────────────────────────────────────────────

function isSupportStaff(i: ButtonInteraction | ModalSubmitInteraction): boolean {
  return i.guildId === SUPPORT_GUILD_ID && i.inCachedGuild() && i.member.roles.cache.has(SUPPORT_ROLE_ID);
}

function parseTicketId(customId: string, prefix: string): number {
  return Number.parseInt(customId.slice(prefix.length), 10);
}

async function handleReplyButton(i: ButtonInteraction): Promise<void> {
  if (!isSupportStaff(i)) {
    await i.reply({ content: T.staffOnly, flags: MessageFlags.Ephemeral });
    return;
  }
  const ticketId = parseTicketId(i.customId, ID.replyButton);
  const ticket = await firstValueFrom(getSupportTicket(ticketId));
  if (!ticket) {
    await i.reply({ content: T.ticketNotFound, flags: MessageFlags.Ephemeral });
    return;
  }
  if (ticket.status === 'closed') {
    await i.reply({ content: T.ticketClosed, flags: MessageFlags.Ephemeral });
    return;
  }

  await i.showModal(
    new ModalBuilder()
      .setCustomId(`${ID.replyModal}${ticketId}`)
      .setTitle(T.replyModalTitle(ticketNumber(ticketId)))
      .addLabelComponents(
        new LabelBuilder()
          .setLabel(T.replyLabel)
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId(ID.replyText)
              .setStyle(TextInputStyle.Paragraph)
              .setMinLength(1)
              .setMaxLength(4000)
              .setRequired(true),
          ),
        imageLabel(ID.img1, T.img1Label),
        imageLabel(ID.img2, T.img2Label),
      ),
  );
}

async function handleReplySubmit(i: ModalSubmitInteraction): Promise<void> {
  if (!isSupportStaff(i) || !i.inCachedGuild()) {
    await i.reply({ content: T.staffOnly, flags: MessageFlags.Ephemeral });
    return;
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  const ticketId = parseTicketId(i.customId, ID.replyModal);
  const ticket = await firstValueFrom(getSupportTicket(ticketId));
  if (!ticket) {
    await i.editReply(T.ticketNotFound);
    return;
  }
  if (ticket.status === 'closed') {
    await i.editReply(T.ticketClosed);
    return;
  }

  const requesterChannel = await fetchTextChannel(i.client, ticket.guild_id, ticket.requester_channel_id);
  if (!requesterChannel) {
    await i.editReply(T.requesterChannelGone);
    return;
  }

  const text = i.fields.getTextInputValue(ID.replyText).trim();
  const { images, ignored } = collectImages(i, [ID.img1, ID.img2]);
  const files = toFiles(images);
  const num = ticketNumber(ticket.id);

  const replyEmbed = new EmbedBuilder()
    .setColor(COLORS.reply)
    .setAuthor(
      SHOW_STAFF_NAME
        ? { name: `${i.member.displayName} — ${T.staffTeam}`, iconURL: i.member.displayAvatarURL() }
        : { name: T.staffTeam },
    )
    .setDescription(text)
    .setFooter({ text: `Ticket #${num}` })
    .setTimestamp();

  // Message chez le demandeur
  await requesterChannel.send({
    content: `<@${ticket.user_id}>`,
    embeds: [replyEmbed],
    files,
    allowedMentions: { users: [ticket.user_id] },
  });

  // Trace dans le salon du support (historique de l'échange)
  if (i.channel?.isSendable()) {
    await i.channel.send({
      embeds: [
        EmbedBuilder.from(replyEmbed)
          .setAuthor({ name: T.replySentBy(i.member.displayName), iconURL: i.member.displayAvatarURL() }),
      ],
      files,
    });
  }

  await i.editReply(T.replySent + (ignored > 0 ? T.ignoredFiles(ignored) : ''));
}

// ─────────────────────────────────────────────────────────────
// 5) Côté support : « Clôturer »
// ─────────────────────────────────────────────────────────────

async function handleCloseButton(i: ButtonInteraction): Promise<void> {
  if (!isSupportStaff(i) || !i.inCachedGuild()) {
    await i.reply({ content: T.staffOnly, flags: MessageFlags.Ephemeral });
    return;
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  const ticketId = parseTicketId(i.customId, ID.closeButton);
  const closed = await closeTicket(i.client, ticketId, i.user.id, i.member.toString());
  await i.editReply(closed ? T.closedDone(ticketNumber(ticketId)) : T.ticketClosed);
}

/**
 * Clôture partagée par le bouton et par `!support close`.
 * Retourne false si le ticket n'existe pas ou était déjà clôturé.
 */
async function closeTicket(client: Client, ticketId: number, closedById: string, closedByLabel: string): Promise<boolean> {
  const ticket = await firstValueFrom(closeSupportTicket(ticketId, closedById));
  if (!ticket) return false;
  if (ticket.requester_channel_id) openRequesterChannels.delete(ticket.requester_channel_id);
  if (ticket.support_channel_id) openSupportChannels.delete(ticket.support_channel_id);

  // Côté demandeur : message + salon passé en lecture seule
  const requesterChannel = await fetchTextChannel(client, ticket.guild_id, ticket.requester_channel_id);
  if (requesterChannel) {
    await requesterChannel.permissionOverwrites
      .edit(ticket.user_id, { SendMessages: false, AttachFiles: false })
      .catch((e) => console.warn('[support] Verrouillage impossible', e));
    await requesterChannel
      .send({ embeds: [new EmbedBuilder().setColor(COLORS.closed).setDescription(T.closedForUser).setTimestamp()] })
      .catch(() => null);
  }

  // Côté support : statut mis à jour + boutons désactivés sur le 1er message
  const supportChannel = await fetchTextChannel(client, SUPPORT_GUILD_ID, ticket.support_channel_id);
  if (supportChannel) {
    const firstMessage = ticket.support_message_id
      ? await supportChannel.messages.fetch(ticket.support_message_id).catch(() => null)
      : null;
    const original = firstMessage?.embeds[0];
    if (firstMessage && original) {
      const updated = EmbedBuilder.from(original)
        .setColor(COLORS.closed)
        .setFields(original.fields.map((f) => (f.name === T.fieldStatus || f.name === 'Statut' ? { ...f, value: T.statusClosed } : f)));
      await firstMessage.edit({ embeds: [updated], components: [staffButtons(ticketId, true)] }).catch(() => null);
    }
    await supportChannel.send(T.closedByStaff(closedByLabel)).catch(() => null);
  }
  return true;
}

// ─────────────────────────────────────────────────────────────
// 6) Commandes cachées côté support : !support …
//    Ignorées en silence hors du serveur de support ou sans le rôle @support.
// ─────────────────────────────────────────────────────────────

const PREFIX = '!support';

/** À appeler dans MessageCreate. Retourne true si le message était une commande !support. */
export async function handleSupportPrefixCommand(message: Message): Promise<boolean> {
  if (message.author.bot || !message.inGuild()) return false;

  const [prefix, sub, ...args] = message.content.trim().split(/\s+/);
  if (prefix?.toLowerCase() !== PREFIX) return false;

  // Commande cachée : aucune réponse pour les non-support
  if (message.guildId !== SUPPORT_GUILD_ID) return true;
  const member = message.member ?? (await message.guild.members.fetch(message.author.id).catch(() => null));
  if (!member?.roles.cache.has(SUPPORT_ROLE_ID)) return true;

  try {
    switch ((sub ?? 'help').toLowerCase()) {
      case 'list':
        await prefixList(message);
        break;
      case 'close':
        await prefixClose(message, args[0], member.toString());
        break;
      default:
        await message.reply(T.prefixHelp);
    }
  } catch (err) {
    console.error('[support] Commande !support', err);
    await message.reply(T.genericError).catch(() => null);
  }
  return true;
}

async function prefixList(message: Message<true>): Promise<void> {
  const tickets = await firstValueFrom(listOpenSupportTickets());
  if (tickets.length === 0) {
    await message.reply(T.noOpenTickets);
    return;
  }

  const lines = tickets.map((t) => {
    const ts = Math.floor(new Date(t.created_at).getTime() / 1000);
    const where = t.support_channel_id ? `<#${t.support_channel_id}>` : '—';
    return `**#${ticketNumber(t.id)}** · ${where} · ${t.guild_name} · ${t.user_tag} · <t:${ts}:R>\n> ${t.subject}`;
  });

  // Découpe en embeds de 4000 caractères max
  const embeds: EmbedBuilder[] = [];
  let buffer = '';
  for (const line of lines) {
    if (buffer.length + line.length + 2 > 4000) {
      embeds.push(new EmbedBuilder().setColor(COLORS.open).setDescription(buffer));
      buffer = '';
    }
    buffer += (buffer ? '\n\n' : '') + line;
  }
  if (buffer) embeds.push(new EmbedBuilder().setColor(COLORS.open).setDescription(buffer));
  embeds[0].setTitle(T.openTicketsTitle(tickets.length));

  // 10 embeds max par message
  for (let k = 0; k < embeds.length; k += 10) {
    await message.reply({ embeds: embeds.slice(k, k + 10), allowedMentions: { parse: [] } });
  }
}

async function prefixClose(message: Message<true>, arg: string | undefined, closedByLabel: string): Promise<void> {
  // Sans numéro : on prend le ticket du salon où la commande est tapée
  let ticketId = arg ? Number.parseInt(arg.replace(/^#/, ''), 10) : NaN;
  if (Number.isNaN(ticketId)) {
    const fromChannel = await firstValueFrom(getSupportTicketBySupportChannel(message.channelId));
    if (!fromChannel) {
      await message.reply(T.prefixCloseUsage);
      return;
    }
    ticketId = fromChannel.id;
  }

  const closed = await closeTicket(message.client, ticketId, message.author.id, closedByLabel);
  await message.reply(closed ? T.closedDone(ticketNumber(ticketId)) : T.ticketNotFoundOrClosed);
}

// ─────────────────────────────────────────────────────────────
// 7) Messages du demandeur → relayés dans le salon du support
// ─────────────────────────────────────────────────────────────

/** Salons des tickets ouverts → id du ticket (évite une requête SQL par message). */
const openRequesterChannels = new Map<string, number>(); // côté serveur client
const openSupportChannels = new Map<string, number>();   // côté serveur de support

/** Préfixe des notes internes du support : ces messages ne sont pas envoyés au demandeur. */
const INTERNAL_NOTE_PREFIX = '//';
let openChannelsLoaded: Promise<void> | null = null;

function ensureOpenChannelsLoaded(): Promise<void> {
  if (!openChannelsLoaded) {
    openChannelsLoaded = firstValueFrom(listOpenSupportTickets())
      .then((tickets) => {
        for (const t of tickets) {
          if (t.requester_channel_id) openRequesterChannels.set(t.requester_channel_id, t.id);
          if (t.support_channel_id) openSupportChannels.set(t.support_channel_id, t.id);
        }
      })
      .catch((err) => {
        openChannelsLoaded = null; // on réessaiera au prochain message
        throw err;
      });
  }
  return openChannelsLoaded;
}

/**
 * À appeler dans MessageCreate. Relaye les messages écrits dans un ticket ouvert :
 *  - salon du demandeur → salon du support ;
 *  - salon du support (membres @support) → salon du demandeur, sauf les notes internes `//…`.
 * Retourne true si le message appartient à un ticket.
 */
export async function handleSupportTicketMessage(message: Message): Promise<boolean> {
  if (message.author.bot || !message.inGuild()) return false;

  try {
    await ensureOpenChannelsLoaded();
  } catch (err) {
    console.error('[support] Chargement des tickets ouverts impossible', err);
    return false;
  }

  const fromRequester = openRequesterChannels.get(message.channelId);
  const fromSupport = openSupportChannels.get(message.channelId);
  const ticketId = fromRequester ?? fromSupport;
  if (ticketId === undefined) return false;
  const direction: 'toSupport' | 'toRequester' = fromRequester !== undefined ? 'toSupport' : 'toRequester';

  // Côté support : seuls les membres @support parlent au demandeur, et `//…` reste interne
  if (direction === 'toRequester') {
    if (message.guildId !== SUPPORT_GUILD_ID) return false;
    if (!message.member?.roles.cache.has(SUPPORT_ROLE_ID)) return true;
    if (message.content.trimStart().startsWith(INTERNAL_NOTE_PREFIX)) return true;
  }

  try {
    const ticket = await firstValueFrom(getSupportTicket(ticketId));
    if (!ticket || ticket.status !== 'open') {
      openRequesterChannels.delete(ticket?.requester_channel_id ?? message.channelId);
      openSupportChannels.delete(ticket?.support_channel_id ?? message.channelId);
      return true;
    }

    const target =
      direction === 'toSupport'
        ? await fetchTextChannel(message.client, SUPPORT_GUILD_ID, ticket.support_channel_id)
        : await fetchTextChannel(message.client, ticket.guild_id, ticket.requester_channel_id);
    if (!target) throw new Error(`Salon cible introuvable pour le ticket #${ticket.id} (${direction})`);

    // Pièces jointes ré-uploadées (les liens d'origine expirent)
    const files = [...message.attachments.values()]
      .filter((a) => a.size <= MAX_IMAGE_BYTES)
      .slice(0, 10)
      .map((a) => ({ attachment: a.url, name: a.name }));

    // Message vide (sticker seul, pièces jointes trop lourdes…) : rien à relayer
    if (!message.content && files.length === 0) return true;

    const embed = new EmbedBuilder()
      .setFooter({ text: `Ticket #${ticketNumber(ticket.id)}` })
      .setTimestamp(message.createdAt);
    if (message.content) embed.setDescription(message.content.slice(0, 4096));

    if (direction === 'toSupport') {
      embed.setColor(COLORS.open).setAuthor({
        name: T.requesterMessageAuthor(`${message.author.username} (${message.author.id})`),
        iconURL: message.author.displayAvatarURL(),
      });
      await target.send({ embeds: [embed], files, allowedMentions: { parse: [] } });
    } else {
      const staff = message.member!;
      embed.setColor(COLORS.reply).setAuthor(
        SHOW_STAFF_NAME
          ? { name: `${staff.displayName} — ${T.staffTeam}`, iconURL: staff.displayAvatarURL() }
          : { name: T.staffTeam },
      );
      await target.send({
        content: `<@${ticket.user_id}>`,
        embeds: [embed],
        files,
        allowedMentions: { users: [ticket.user_id] },
      });
    }

    // Accusé de réception discret : le message est bien parti
    await message.react('📨').catch(() => null);
  } catch (err) {
    console.error('[support] Relais du message échoué', err);
    await message.reply(T.relayFailed).catch(() => null);
  }
  return true;
}

// ─────────────────────────────────────────────────────────────
// Utilitaires
// ─────────────────────────────────────────────────────────────

function ticketNumber(id: number): string {
  return String(id).padStart(4, '0');
}

function slug(s: string): string {
  return (
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 20) || 'member'
  );
}

/** Récupère les images des champs upload ; ignore ce qui n'est pas une image ou qui est trop lourd. */
function collectImages(i: ModalSubmitInteraction, ids: string[]): { images: Attachment[]; ignored: number } {
  const images: Attachment[] = [];
  let ignored = 0;
  for (const id of ids) {
    const files = i.fields.getUploadedFiles(id);
    files?.forEach((a) => {
      if (a.contentType?.startsWith('image/') && a.size <= MAX_IMAGE_BYTES) images.push(a);
      else ignored++;
    });
  }
  return { images, ignored };
}

/** Les URL d'upload de modal sont temporaires : on ré-uploade les fichiers dans les messages. */
function toFiles(images: Attachment[]): { attachment: string; name: string }[] {
  return images.map((a, idx) => {
    const ext = a.name.includes('.') ? a.name.split('.').pop()!.toLowerCase() : 'png';
    return { attachment: a.url, name: `image-${idx + 1}.${ext}` };
  });
}

async function fetchTextChannel(
  client: Client,
  guildId: string,
  channelId: string | null,
): Promise<TextChannel | null> {
  if (!channelId) return null;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return null;
  const ch = await guild.channels.fetch(channelId).catch(() => null);
  return ch?.type === ChannelType.GuildText ? ch : null;
}