-- Lua hook: notify Spring Boot API when a new study is stored in Orthanc
-- This triggers T1-09 (study ingestion into PostgreSQL within 60 seconds)

function OnStableStudy(studyId, tags, metadata)
  local apiUrl = "http://api:8080/api/v1/internal/studies/notify"

  local body = string.format(
    '{"orthancStudyId":"%s"}',
    studyId
  )

  local headers = {}
  headers["Content-Type"] = "application/json"

  -- Internal call — no auth needed (API is on private Docker network)
  local success, answer, code = HttpPost(apiUrl, body, headers)

  if success then
    print("Notified API of new study: " .. studyId .. " (HTTP " .. code .. ")")
  else
    print("WARNING: Failed to notify API of study: " .. studyId)
  end
end
