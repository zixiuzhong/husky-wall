CREATE TABLE `campus_welcome_receipts` (
	`mailbox` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`ticket_id` text,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `campus_welcome_receipts_member_id_unique` ON `campus_welcome_receipts` (`member_id`);
--> statement-breakpoint
-- Both domains were awarded at signup before receipts existed. A missing
-- coupon can mean it was redeemed. Reserve their verified mailbox keys
-- without adding or removing anything from existing wallets.
WITH historical AS (
  SELECT member_id, lower(substr(email,1,instr(email,'@')-1)) AS local
  FROM email_identities
  WHERE lower(substr(email,instr(email,'@')+1)) IN ('northeastern.edu','husky.neu.edu')
)
INSERT OR IGNORE INTO campus_welcome_receipts(mailbox,member_id)
SELECT substr(local,1,instr(local||'+','+')-1)||'@northeastern.edu',member_id
FROM historical ORDER BY member_id;
--> statement-breakpoint
-- Sites applies migrations before switching Workers. Capture legacy gifts
-- created in the intervening window at the instant their email is verified.
CREATE TRIGGER campus_welcome_capture_legacy AFTER INSERT ON email_identities
WHEN lower(substr(NEW.email,instr(NEW.email,'@')+1)) IN ('northeastern.edu','husky.neu.edu')
  AND EXISTS (SELECT 1 FROM members m,json_each(m.wallet,'$.coupons') c
    WHERE m.id=NEW.member_id AND json_extract(c.value,'$.reason')='Northeastern email')
BEGIN
  INSERT OR IGNORE INTO campus_welcome_receipts(mailbox,member_id)
  VALUES (lower(substr(NEW.email,1,min(instr(NEW.email,'@'),instr(NEW.email||'+','+'))-1))||'@northeastern.edu',NEW.member_id);
END;
