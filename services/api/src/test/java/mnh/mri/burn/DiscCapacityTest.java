package mnh.mri.burn;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Arrays;
import org.junit.jupiter.api.Test;

class DiscCapacityTest {

  private static final long MB = 1_000_000L;

  @Test
  void everyFileTakesWholeSectors() {
    long one = DiscCapacity.footprint(1);
    long full = DiscCapacity.footprint(2048);
    long twoSectors = DiscCapacity.footprint(2049);
    assertThat(full - one).as("only the 1 % margin differs").isLessThan(30);
    assertThat(twoSectors - full).isBetween(2048L, 2048L + 30);
  }

  @Test
  void footprintIncludesFilesystemOverhead() {
    assertThat(DiscCapacity.footprint()).isEqualTo(DiscCapacity.FIXED_OVERHEAD_BYTES);
    assertThat(DiscCapacity.footprint(10 * MB)).isGreaterThan(10 * MB + DiscCapacity.FIXED_OVERHEAD_BYTES);
  }

  @Test
  void estimateIsAnUpperBoundOfTheExactFootprint() {
    long[] sizes = {513_000, 513_100, 2048, 1, 700_000};
    long total = Arrays.stream(sizes).sum();
    assertThat(DiscCapacity.estimate(total, sizes.length)).isGreaterThanOrEqualTo(DiscCapacity.footprint(sizes));
  }

  @Test
  void smallStudyFitsOnACd() {
    long footprint = DiscCapacity.estimate(120 * MB, 300);
    assertThat(DiscCapacity.fits(footprint, DiscMedia.CD)).isTrue();
    assertThat(DiscCapacity.smallestFitting(footprint)).contains(DiscMedia.CD);
    assertThat(DiscCapacity.refusal(footprint, DiscMedia.CD)).isEmpty();
  }

  @Test
  void studyJustOverACdNeedsADvd() {
    long footprint = DiscCapacity.estimate(730 * MB, 2400);
    assertThat(DiscCapacity.fits(footprint, DiscMedia.CD)).isFalse();
    assertThat(DiscCapacity.smallestFitting(footprint)).contains(DiscMedia.DVD);
    assertThat(DiscCapacity.refusal(footprint, DiscMedia.CD))
        .hasValueSatisfying(msg -> assertThat(msg).contains("does not fit").contains("DVD"));
  }

  @Test
  void studyLargerThanADvdIsRefusedWithAnAlternative() {
    long footprint = DiscCapacity.estimate(5_000 * MB, 10_000);
    assertThat(DiscCapacity.smallestFitting(footprint)).isEmpty();
    assertThat(DiscCapacity.refusal(footprint, DiscMedia.DVD))
        .hasValueSatisfying(msg -> assertThat(msg).contains("USB"));
  }

  @Test
  void exactCapacityFitsAndOneByteMoreDoesNot() {
    assertThat(DiscCapacity.fits(DiscMedia.CD.capacityBytes(), DiscMedia.CD)).isTrue();
    assertThat(DiscCapacity.fits(DiscMedia.CD.capacityBytes() + 1, DiscMedia.CD)).isFalse();
  }

  @Test
  void rejectsNegativeSizes() {
    assertThatThrownBy(() -> DiscCapacity.estimate(-1, 0)).isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> DiscCapacity.footprint(-5)).isInstanceOf(IllegalArgumentException.class);
  }

  @Test
  void humanBytesUsesPackagingUnits() {
    assertThat(DiscCapacity.humanBytes(DiscMedia.CD.capacityBytes())).isEqualTo("737 MB");
    assertThat(DiscCapacity.humanBytes(DiscMedia.DVD.capacityBytes())).isEqualTo("4.7 GB");
  }
}
