package mnh.mri.notification;

import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.mail.MailException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessagePreparator;

import jakarta.mail.internet.MimeMessage;
import java.io.InputStream;

/**
 * Provides a no-op JavaMailSender when MAIL_HOST is not configured.
 * This prevents startup failures in development and test environments.
 */
@Configuration
public class MailConfig {

  @Bean
  @ConditionalOnMissingBean(JavaMailSender.class)
  @ConditionalOnProperty(name = "spring.mail.host", havingValue = "", matchIfMissing = true)
  public JavaMailSender nullMailSender() {
    return new NoOpMailSender();
  }

  private static final class NoOpMailSender implements JavaMailSender {
    @Override public MimeMessage createMimeMessage() { return null; }
    @Override public MimeMessage createMimeMessage(InputStream is) { return null; }
    @Override public void send(MimeMessage msg) {}
    @Override public void send(MimeMessage... msgs) {}
    @Override public void send(MimeMessagePreparator prep) {}
    @Override public void send(MimeMessagePreparator... preps) {}
    @Override public void send(SimpleMailMessage msg) {}
    @Override public void send(SimpleMailMessage... msgs) {}
  }
}
