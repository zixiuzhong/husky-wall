CREATE TABLE `admin_ink_changes` (
	`request_id` text PRIMARY KEY NOT NULL,
	`actor_id` text NOT NULL,
	`member_id` text NOT NULL,
	`day` integer NOT NULL,
	`revision` integer NOT NULL,
	`action` text NOT NULL,
	`amount` integer,
	FOREIGN KEY (`actor_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
