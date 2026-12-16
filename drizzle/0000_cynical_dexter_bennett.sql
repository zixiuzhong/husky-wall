CREATE TABLE `files` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`bytes` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `members` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`credential` text NOT NULL,
	`invite_code` text NOT NULL,
	`inviter_id` text,
	`revision` integer DEFAULT 0 NOT NULL,
	`wallet` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `members_email_unique` ON `members` (`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `members_invite_code_unique` ON `members` (`invite_code`);--> statement-breakpoint
CREATE INDEX `members_inviter` ON `members` (`inviter_id`);--> statement-breakpoint
CREATE TABLE `posts` (
	`sequence` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`member_id` text NOT NULL,
	`request_id` text NOT NULL,
	`board` text NOT NULL,
	`body` text NOT NULL,
	`file_id` text,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `posts_id_unique` ON `posts` (`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `posts_submission` ON `posts` (`member_id`,`request_id`);--> statement-breakpoint
CREATE INDEX `posts_board_sequence` ON `posts` (`board`,`sequence`);--> statement-breakpoint
CREATE INDEX `posts_file` ON `posts` (`file_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`digest` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`expires` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sessions_expires` ON `sessions` (`expires`);