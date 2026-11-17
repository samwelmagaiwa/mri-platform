package mnh.mri.worklist;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import mnh.mri.study.repository.StudyRepository;
import org.springframework.stereotype.Service;

@Service
public class WorklistModalityService {

    private final StudyRepository studyRepository;

    public WorklistModalityService(StudyRepository studyRepository) {
        this.studyRepository = studyRepository;
    }

    public List<ModalityCountDto> getCounts() {
        List<Object[]> rows = studyRepository.countPendingByModality();

        Map<ModalityGroup, Long> tally = new EnumMap<>(ModalityGroup.class);
        for (ModalityGroup g : ModalityGroup.values()) {
            if (g != ModalityGroup.ALL) tally.put(g, 0L);
        }

        for (Object[] row : rows) {
            String dicomCode = (String) row[0];
            long cnt = ((Number) row[1]).longValue();
            ModalityGroup group = ModalityGroup.fromDicomCode(dicomCode);
            tally.merge(group, cnt, Long::sum);
        }

        long total = tally.values().stream().mapToLong(Long::longValue).sum();

        List<ModalityCountDto> result = new ArrayList<>();
        result.add(new ModalityCountDto(
            ModalityGroup.ALL.getCode(),
            ModalityGroup.ALL.getLabel(),
            ModalityGroup.ALL.getIcon(),
            null,
            total
        ));

        Arrays.stream(ModalityGroup.values())
            .filter(g -> g != ModalityGroup.ALL)
            .forEach(g -> result.add(new ModalityCountDto(
                g.getCode(),
                g.getLabel(),
                g.getIcon(),
                g.getDicomCodes(),
                tally.getOrDefault(g, 0L)
            )));

        return result;
    }
}
