package mnh.mri.dicomnode.pacs;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Arrays;
import java.util.List;
import org.springframework.stereotype.Component;

/** Resolves a host name to its IPv4/IPv6 addresses (empty if it does not resolve). */
@FunctionalInterface
public interface HostResolver {

  List<String> resolve(String hostName);

  /** System DNS, as the server itself sees it. */
  @Component
  class SystemHostResolver implements HostResolver {
    @Override
    public List<String> resolve(String hostName) {
      try {
        return Arrays.stream(InetAddress.getAllByName(hostName)).map(InetAddress::getHostAddress).distinct().toList();
      } catch (UnknownHostException | SecurityException e) {
        return List.of();
      }
    }
  }
}
