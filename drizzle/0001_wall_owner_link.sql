CREATE TABLE `owner_link` (
	`slot` integer PRIMARY KEY NOT NULL,
	`provider_id` text NOT NULL,
	`member_id` text NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `owner_link_provider_id_unique` ON `owner_link` (`provider_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `owner_link_member_id_unique` ON `owner_link` (`member_id`);