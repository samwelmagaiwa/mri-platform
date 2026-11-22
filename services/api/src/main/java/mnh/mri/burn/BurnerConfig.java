package mnh.mri.burn;

import java.time.Clock;
import java.time.Duration;
import java.util.Arrays;
import mnh.mri.burn.agent.AgentDiscBurner;
import mnh.mri.burn.agent.BurnAgentHub;
import mnh.mri.burn.device.DiscBurner;
import mnh.mri.burn.device.ProcessCommandRunner;
import mnh.mri.burn.device.SimulatedDiscBurner;
import mnh.mri.burn.device.XorrisoDiscBurner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

/**
 * Selects the disc burner from {@code burner.mode}. With {@code none} (the default) there
 * is no {@link DiscBurner} bean, and burn requests are refused with an explanation.
 */
@Configuration
@EnableConfigurationProperties(BurnerProperties.class)
public class BurnerConfig {

  private static final long MB = 1_000_000L;
  /** How often a job looks at what the burn station reported. */
  private static final Duration AGENT_POLL = Duration.ofMillis(500);

  @Bean
  @ConditionalOnProperty(name = "burner.mode", havingValue = "xorriso")
  DiscBurner xorrisoDiscBurner(BurnerProperties props) {
    return new XorrisoDiscBurner(props.xorrisoPath(), new ProcessCommandRunner(props.commandTimeout()),
        props.discWaitTimeout(), Duration.ofSeconds(5));
  }

  @Bean
  @ConditionalOnProperty(name = "burner.mode", havingValue = "agent")
  BurnAgentHub burnAgentHub(BurnerProperties props) {
    return new BurnAgentHub(Clock.systemUTC(), props.agent().offlineAfter());
  }

  @Bean
  @ConditionalOnProperty(name = "burner.mode", havingValue = "agent")
  DiscBurner agentDiscBurner(BurnAgentHub hub, BurnerProperties props) {
    return new AgentDiscBurner(hub, props, AGENT_POLL);
  }

  /** Development and tests only: refused under a production profile so it can never pose as a real burner. */
  @Bean
  @ConditionalOnProperty(name = "burner.mode", havingValue = "simulated")
  DiscBurner simulatedDiscBurner(BurnerProperties props, Environment env) {
    if (Arrays.stream(env.getActiveProfiles()).anyMatch(p -> p.equalsIgnoreCase("prod")
        || p.equalsIgnoreCase("production"))) {
      throw new IllegalStateException("burner.mode=simulated is for development only and is refused under the "
          + "production profile. Use agent, xorriso or none.");
    }
    BurnerProperties.Simulated sim = props.simulated();
    return new SimulatedDiscBurner(props.workDir().resolve("simulated-drives"),
        sim.writeMbPerSecond() * MB, sim.readMbPerSecond() * MB, sim.failStage());
  }
}
