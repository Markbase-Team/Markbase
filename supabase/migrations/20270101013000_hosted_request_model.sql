-- Which model answered a request to Markbase's own agent, so that what it cost
-- adds up by account and by model in one place, whichever company's model it
-- was. Null for the requests from before, and for one that is still running.
--
-- Nothing reads or writes it yet: the code that does comes in a later release.
alter table docs.hosted_requests add column if not exists model text;
