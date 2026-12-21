export interface FolderSummary {
  path: string;
  name: string;
  kind:
    | 'inbox'
    | 'sent'
    | 'drafts'
    | 'starred'
    | 'important'
    | 'all'
    | 'spam'
    | 'trash'
    | 'custom';
  specialUse: string | null;
  total: number;
  unread: number;
}

export interface EmailListItem {
  uid: number;
  fromName: string;
  fromAddress: string;
  subject: string;
  date: string;
  snippet: string;
  isRead: boolean;
  isFlagged: boolean;
}

export interface EmailAddress {
  name: string;
  address: string;
}

export interface EmailAttachment {
  index: number;
  filename: string;
  contentType: string;
  size: number;
}

export interface EmailDetail {
  uid: number;
  folder: string;
  subject: string;
  from: EmailAddress[];
  to: EmailAddress[];
  cc: EmailAddress[];
  date: string;
  messageId: string;
  inReplyTo: string;
  references: string;
  text: string;
  html: string;
  isRead: boolean;
  isFlagged: boolean;
  attachments: EmailAttachment[];
}

export interface SessionState {
  token: string;
  email: string;
}
