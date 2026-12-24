-- Rollback 032: Remove Developer Support Messaging/Calls & Organization Conference Rooms
BEGIN;

DROP TABLE IF EXISTS organization_conference_rooms;
DROP TABLE IF EXISTS developer_support_calls;
DROP TABLE IF EXISTS developer_support_messages;

COMMIT;
