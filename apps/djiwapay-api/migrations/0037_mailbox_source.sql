-- Which Gmail inbox a payment mail came from (null = main Google account or another source), and the card network of a wallet.
alter table finance.inbound_messages add column if not exists mailbox_id uuid;
update finance.inbound_messages m set mailbox_id = i.account_id from finance.gmail_import i where m.import_id::text = i.id::text and i.account_id is not null and m.mailbox_id is null;
create index if not exists inbound_messages_mailbox on finance.inbound_messages (user_id, mailbox_id) where mailbox_id is not null;
alter table finance.accounts add column if not exists network text;
