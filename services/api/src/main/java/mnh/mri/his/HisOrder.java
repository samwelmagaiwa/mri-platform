package mnh.mri.his;

import jakarta.persistence.*;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

@Entity
@Table(name = "his_orders")
public class HisOrder {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;

    @Column(name = "external_order_id", nullable = false, unique = true)
    private String externalOrderId;

    @Column(name = "patient_id", nullable = false)
    private String patientId;

    @Column(name = "patient_name")
    private String patientName;

    @Column(name = "ordered_modality", nullable = false)
    private String orderedModality;

    @Column(name = "accession_number")
    private String accessionNumber;

    @Column(name = "scheduled_date", nullable = false)
    private LocalDate scheduledDate;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private HisOrderStatus status = HisOrderStatus.SCHEDULED;

    @Column(name = "synced_at", nullable = false)
    private Instant syncedAt = Instant.now();

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt = Instant.now();

    @PreUpdate
    void onUpdate() { this.updatedAt = Instant.now(); }

    public UUID getId()                   { return id; }
    public String getExternalOrderId()    { return externalOrderId; }
    public String getPatientId()          { return patientId; }
    public String getPatientName()        { return patientName; }
    public String getOrderedModality()    { return orderedModality; }
    public String getAccessionNumber()    { return accessionNumber; }
    public LocalDate getScheduledDate()   { return scheduledDate; }
    public HisOrderStatus getStatus()     { return status; }
    public Instant getSyncedAt()          { return syncedAt; }

    public void setExternalOrderId(String v) { this.externalOrderId = v; }
    public void setPatientId(String v)       { this.patientId = v; }
    public void setPatientName(String v)     { this.patientName = v; }
    public void setOrderedModality(String v) { this.orderedModality = v; }
    public void setAccessionNumber(String v) { this.accessionNumber = v; }
    public void setScheduledDate(LocalDate v){ this.scheduledDate = v; }
    public void setStatus(HisOrderStatus v)  { this.status = v; }
    public void setSyncedAt(Instant v)       { this.syncedAt = v; }
}
