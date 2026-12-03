-- LIN-819: the recording notice is part of the greeting text; the agent no longer adds it. Assistants that said it
-- (notice on, calls recorded) get the sentence written into their greeting and outside-hours greeting, before the
-- closing question, as a call said it: the owner's own sentence, else the default in the assistant's main language.
-- A greeting that already says the call is recorded is left as it is. Then the old columns go (also the unused
-- workspace_settings copies from before 0177).
UPDATE "assistants" AS a SET "greeting" = CASE
    WHEN a."greeting" ~ '^(.*[.!?。！？।])\s+([^.!?。！？।]+[?？])\s*$'
      THEN regexp_replace(a."greeting", '^(.*[.!?。！？।])\s+([^.!?。！？।]+[?？])\s*$', '\1 ' || replace(n."sentence", '\', '\\') || ' \2')
    ELSE btrim(a."greeting") || ' ' || n."sentence"
  END
FROM (
  SELECT a."id", COALESCE(NULLIF(btrim(a."recording_notice"), ''), CASE a."languages"->>'main'
      WHEN 'es' THEN 'Esta llamada puede ser grabada y transcrita.'
      WHEN 'fr' THEN 'Cet appel peut être enregistré et transcrit.'
      WHEN 'de' THEN 'Dieser Anruf wird möglicherweise aufgezeichnet und transkribiert.'
      WHEN 'it' THEN 'Questa chiamata potrebbe essere registrata e trascritta.'
      WHEN 'pt' THEN 'Esta ligação pode ser gravada e transcrita.'
      WHEN 'nl' THEN 'Dit gesprek kan worden opgenomen en getranscribeerd.'
      WHEN 'ru' THEN 'Этот звонок может записываться и расшифровываться.'
      WHEN 'hi' THEN 'यह कॉल रिकॉर्ड और ट्रांसक्राइब की जा सकती है।'
      WHEN 'ja' THEN 'この通話は録音および文字起こしされる場合があります。'
      WHEN 'zh' THEN '本次通话可能会被录音并转写为文字。'
      WHEN 'ko' THEN '이 통화는 녹음 및 텍스트로 변환될 수 있습니다.'
      WHEN 'pl' THEN 'Ta rozmowa może być nagrywana i transkrybowana.'
      WHEN 'tr' THEN 'Bu görüşme kaydedilebilir ve yazıya dökülebilir.'
      WHEN 'vi' THEN 'Cuộc gọi này có thể được ghi âm và chuyển thành văn bản.'
      WHEN 'id' THEN 'Panggilan ini mungkin direkam dan ditranskripsikan.'
      WHEN 'sv' THEN 'Samtalet kan komma att spelas in och transkriberas.'
      WHEN 'ar' THEN 'قد يتم تسجيل هذه المكالمة وتحويلها إلى نص.'
      WHEN 'uk' THEN 'Цей дзвінок може записуватися та розшифровуватися.'
      WHEN 'ro' THEN 'Acest apel poate fi înregistrat și transcris.'
      WHEN 'cs' THEN 'Tento hovor může být nahráván a přepisován.'
      WHEN 'el' THEN 'Αυτή η κλήση ενδέχεται να καταγράφεται και να απομαγνητοφωνείται.'
      WHEN 'da' THEN 'Opkaldet kan blive optaget og transskriberet.'
      WHEN 'fi' THEN 'Tämä puhelu saatetaan tallentaa ja litteroida.'
      WHEN 'no' THEN 'Denne samtalen kan bli tatt opp og transkribert.'
      WHEN 'hu' THEN 'Ez a hívás rögzítésre és átírásra kerülhet.'
      ELSE 'This call may be recorded and transcribed.'
    END) AS "sentence"
  FROM "assistants" AS a
  WHERE a."recording_notice_on" AND a."record_calls"
) AS n
WHERE n."id" = a."id" AND btrim(COALESCE(a."greeting", '')) <> '' AND a."greeting" !~* 'record|grabad|grabar|grabaci|enregistr|aufgezeichnet|aufgenommen|aufnahme|aufzeichnung|registrat[ao]|registrazion|gravad|gravaç|gravar|opgenomen|opname|запис|रिकॉर्ड|録音|录音|녹음|nagryw|kaydedil|kayıt|ghi âm|direkam|rekaman|spelas? in|inspel|تسجيل|înregistr|nahráv|καταγρ|ηχογραφ|optag|tallen|tatt opp|opptak|rögzít';
--> statement-breakpoint
UPDATE "assistants" AS a SET "greeting_outside" = CASE
    WHEN a."greeting_outside" ~ '^(.*[.!?。！？।])\s+([^.!?。！？।]+[?？])\s*$'
      THEN regexp_replace(a."greeting_outside", '^(.*[.!?。！？।])\s+([^.!?。！？।]+[?？])\s*$', '\1 ' || replace(n."sentence", '\', '\\') || ' \2')
    ELSE btrim(a."greeting_outside") || ' ' || n."sentence"
  END
FROM (
  SELECT a."id", COALESCE(NULLIF(btrim(a."recording_notice"), ''), CASE a."languages"->>'main'
      WHEN 'es' THEN 'Esta llamada puede ser grabada y transcrita.'
      WHEN 'fr' THEN 'Cet appel peut être enregistré et transcrit.'
      WHEN 'de' THEN 'Dieser Anruf wird möglicherweise aufgezeichnet und transkribiert.'
      WHEN 'it' THEN 'Questa chiamata potrebbe essere registrata e trascritta.'
      WHEN 'pt' THEN 'Esta ligação pode ser gravada e transcrita.'
      WHEN 'nl' THEN 'Dit gesprek kan worden opgenomen en getranscribeerd.'
      WHEN 'ru' THEN 'Этот звонок может записываться и расшифровываться.'
      WHEN 'hi' THEN 'यह कॉल रिकॉर्ड और ट्रांसक्राइब की जा सकती है।'
      WHEN 'ja' THEN 'この通話は録音および文字起こしされる場合があります。'
      WHEN 'zh' THEN '本次通话可能会被录音并转写为文字。'
      WHEN 'ko' THEN '이 통화는 녹음 및 텍스트로 변환될 수 있습니다.'
      WHEN 'pl' THEN 'Ta rozmowa może być nagrywana i transkrybowana.'
      WHEN 'tr' THEN 'Bu görüşme kaydedilebilir ve yazıya dökülebilir.'
      WHEN 'vi' THEN 'Cuộc gọi này có thể được ghi âm và chuyển thành văn bản.'
      WHEN 'id' THEN 'Panggilan ini mungkin direkam dan ditranskripsikan.'
      WHEN 'sv' THEN 'Samtalet kan komma att spelas in och transkriberas.'
      WHEN 'ar' THEN 'قد يتم تسجيل هذه المكالمة وتحويلها إلى نص.'
      WHEN 'uk' THEN 'Цей дзвінок може записуватися та розшифровуватися.'
      WHEN 'ro' THEN 'Acest apel poate fi înregistrat și transcris.'
      WHEN 'cs' THEN 'Tento hovor může být nahráván a přepisován.'
      WHEN 'el' THEN 'Αυτή η κλήση ενδέχεται να καταγράφεται και να απομαγνητοφωνείται.'
      WHEN 'da' THEN 'Opkaldet kan blive optaget og transskriberet.'
      WHEN 'fi' THEN 'Tämä puhelu saatetaan tallentaa ja litteroida.'
      WHEN 'no' THEN 'Denne samtalen kan bli tatt opp og transkribert.'
      WHEN 'hu' THEN 'Ez a hívás rögzítésre és átírásra kerülhet.'
      ELSE 'This call may be recorded and transcribed.'
    END) AS "sentence"
  FROM "assistants" AS a
  WHERE a."recording_notice_on" AND a."record_calls"
) AS n
WHERE n."id" = a."id" AND btrim(COALESCE(a."greeting_outside", '')) <> '' AND a."greeting_outside" !~* 'record|grabad|grabar|grabaci|enregistr|aufgezeichnet|aufgenommen|aufnahme|aufzeichnung|registrat[ao]|registrazion|gravad|gravaç|gravar|opgenomen|opname|запис|रिकॉर्ड|録音|录音|녹음|nagryw|kaydedil|kayıt|ghi âm|direkam|rekaman|spelas? in|inspel|تسجيل|înregistr|nahráv|καταγρ|ηχογραφ|optag|tallen|tatt opp|opptak|rögzít';
--> statement-breakpoint
