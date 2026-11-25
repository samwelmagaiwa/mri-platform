package mnh.mri.his.external;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/**
 * Raw item returned by the Jeeva HIS radiology_worklist endpoint.
 *
 * orderType  : R=Radiology, L=Laboratory
 * orderStatus: P=Pending, A=Accepted, R=Reported, V=Verified
 * testStatus : same codes as orderStatus
 * sequenceNumber: ordering within one patient when multiple exams are booked —
 *               lower number = do first (e.g. Dr wants X-Ray before MRI).
 * age format : YY.MM.DD (years.months.days)
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record JeevaWorklistItem(
    String workList,
    String orderNumber,
    String orderDate,
    String orderTime,
    String orderType,
    String registrationNumber,
    String medicalRecordNumber,
    String patientName,
    String age,
    String sex,
    String orderStatus,
    String labTypeCode,
    String testCode,
    String sequenceNumber,
    String serviceCode,
    String serviceName,
    String testStatus,
    String labDepartmentCode,
    String departmentCode,
    String labDepartmentDescription,
    /** e.g. "MLG MRI", "MLG CT" — used as the primary modality routing key */
    String subGroupName,
    String status
) {}
