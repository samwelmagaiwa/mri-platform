-- Lua hook: notify Spring Boot API when a new study is stored in Orthanc
-- This triggers T1-09 (study ingestion into PostgreSQL within 60 seconds).
--
-- The request carries a shared secret (X-Webhook-Secret) so the API can reject
-- calls that do not come from this Orthanc instance. If the API is unreachable,
-- the study is still picked up by the API's scheduled Orthanc reconciliation.

local API_URL = "http://api:8080/api/v1/webhook/orthanc"
local WEBHOOK_SECRET = os.getenv("ORTHANC_WEBHOOK_SECRET")

if WEBHOOK_SECRET == nil or WEBHOOK_SECRET == "" then
  print("WARNING: ORTHANC_WEBHOOK_SECRET is not set; the API will reject study notifications")
end

function OnStableStudy(studyId, tags, metadata)
  -- Payload matches OrthancWebhookPayload: ID, ResourceType, Path
  local body = string.format(
    '{"ID":"%s","ResourceType":"Study","Path":"/studies/%s"}',
    studyId, studyId
  )

  local headers = {}
  headers["Content-Type"] = "application/json"
  headers["X-Webhook-Secret"] = WEBHOOK_SECRET or ""

  -- Orthanc's HttpPost returns the response body, or nil on HTTP/network error.
  local ok, answer = pcall(HttpPost, API_URL, body, headers)

  if ok and answer ~= nil then
    print("Notified API of new study: " .. studyId)
  else
    print("WARNING: Failed to notify API of study " .. studyId ..
          " (will be picked up by scheduled reconciliation)")
  end
end
