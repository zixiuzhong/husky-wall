ALTER TABLE `comments` ADD `notify_to` text REFERENCES members(id);--> statement-breakpoint
ALTER TABLE `comments` ADD `notification_read` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Existing replies remain available in the inbox without raising retroactive alerts.
UPDATE comments SET notify_to = (SELECT member_id FROM posts WHERE id = comments.post_id), notification_read = 1
WHERE EXISTS (SELECT 1 FROM posts WHERE id = comments.post_id AND member_id <> comments.member_id AND body <> '');
--> statement-breakpoint
CREATE INDEX `comments_notification_feed` ON `comments` (`notify_to`,`sequence`) WHERE notify_to IS NOT NULL;--> statement-breakpoint
CREATE INDEX `comments_notification_unread` ON `comments` (`notify_to`) WHERE notify_to IS NOT NULL AND notification_read = 0;