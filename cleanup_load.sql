DELETE FROM order_items WHERE order_id IN (SELECT o.id FROM orders o JOIN users u ON u.id=o.user_id WHERE u.phone LIKE '0109999%');
DELETE FROM order_events WHERE order_id IN (SELECT o.id FROM orders o JOIN users u ON u.id=o.user_id WHERE u.phone LIKE '0109999%');
DELETE FROM orders WHERE user_id IN (SELECT id FROM users WHERE phone LIKE '0109999%');
DELETE FROM addresses WHERE user_id IN (SELECT id FROM users WHERE phone LIKE '0109999%');
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE phone LIKE '0109999%');
DELETE FROM users WHERE phone LIKE '0109999%';
UPDATE settings SET value='0' WHERE key='accepting_orders';
UPDATE settings SET value='التطبيق في وضع المعاينة — الطلبات متوقفة مؤقتاً لحد ما الأسعار ومواعيد العمل وطريقة الدفع تتأكد. تقدر تتصفح المنيو والأسعار.' WHERE key='notice';
