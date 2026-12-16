CREATE TABLE `email_challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`address_key` text NOT NULL,
	`code_hash` text NOT NULL,
	`issued` integer NOT NULL,
	`expires` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`state` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `email_challenges_email` ON `email_challenges` (`email`,`issued`);--> statement-breakpoint
CREATE INDEX `email_challenges_address` ON `email_challenges` (`address_key`,`issued`);--> statement-breakpoint
CREATE INDEX `email_challenges_issued` ON `email_challenges` (`issued`);--> statement-breakpoint
CREATE TABLE `email_identities` (
	`email` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_identities_member_id_unique` ON `email_identities` (`member_id`);--> statement-breakpoint
ALTER TABLE `sessions` ADD `verified_email` text;