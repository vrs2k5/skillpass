CREATE UNIQUE INDEX "Certificate_one_valid_per_candidate_course"
ON "Certificate" ("candidateId", "courseId")
WHERE "status" = 'VALID';