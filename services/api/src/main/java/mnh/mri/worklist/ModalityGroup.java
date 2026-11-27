package mnh.mri.worklist;

import java.util.Arrays;
import java.util.List;

public enum ModalityGroup {

    ALL("ALL",   "All Modalities",        "grid_view"),
    XRAY("XRAY", "X-Ray",                 "photo_camera_front", "CR", "DX", "DR"),
    CT("CT",     "CT Scan",               "biotech",            "CT"),
    MR("MR",     "MRI",                   "hub",                "MR"),
    US("US",     "Ultrasound",            "water_drop",         "US"),
    MG("MG",     "Mammography",           "favorite_border",    "MG"),
    FL("FL",     "Fluoroscopy",           "animation",          "RF"),
    XA("XA",     "Angiography / IR",      "device_hub",         "XA"),
    NM("NM",     "Nuclear Medicine",      "science",            "NM"),
    PT("PT",     "PET / PET-CT",          "blur_on",            "PT"),
    BMD("BMD",   "Bone Densitometry",     "accessibility",      "BMD", "DXA"),
    OPT("OPT",   "OCT",                   "visibility",         "OPT"),
    OTHER("OTHER", "Other",               "more_horiz");

    private final String code;
    private final String label;
    private final String icon;
    private final List<String> dicomCodes;

    ModalityGroup(String code, String label, String icon, String... dicomCodes) {
        this.code = code;
        this.label = label;
        this.icon = icon;
        this.dicomCodes = List.of(dicomCodes);
    }

    public String getCode()            { return code; }
    public String getLabel()           { return label; }
    public String getIcon()            { return icon; }
    public List<String> getDicomCodes(){ return dicomCodes; }

    public static ModalityGroup fromDicomCode(String dicomCode) {
        if (dicomCode == null) return OTHER;
        String upper = dicomCode.toUpperCase();
        return Arrays.stream(values())
            .filter(g -> g != ALL && g.dicomCodes.contains(upper))
            .findFirst()
            .orElse(OTHER);
    }
}
