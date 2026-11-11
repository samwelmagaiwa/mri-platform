-- Lua hook: notify Spring Boot API when a new study is stored in Orthanc
-- This triggers T1-09 (study ingestion into PostgreSQL within 60 seconds)

function OnStableStudy(studyId, tags, metadata)
  local apiUrl = "http://api:8080/api/v1/webhook/orthanc"

  -- Payload matches OrthancWebhookPayload: ID, ResourceType, Path
  local body = string.format(
    '{"ID":"%s","ResourceType":"Study","Path":"/studies/%s"}',
    studyId, studyId
  )

  local headers = {}
  headers["Content-Type"] = "application/json"

  local success, answer, code = HttpPost(apiUrl, body, headers)

  if success then
    print("Notified API of new study: " .. studyId .. " (HTTP " .. tostring(code) .. ")")
  else
    print("WARNING: Failed to notify API of study: " .. studyId)
  end
end
